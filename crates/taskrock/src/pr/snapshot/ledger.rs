//! The GitHub records that show who changed the records of a reviewer.

use std::collections::HashSet;

use serde::{Deserialize, Deserializer};
use serde_json::json;

use super::comments::{Comment, Markers};
use crate::config::Reviewer;
use crate::error::Error;
use crate::gh::Gh;
use crate::github::graphql;
use crate::link::PullLink;

mod edits;
pub(super) use edits::Edit;

#[cfg(test)]
mod tests;

/// The most pages of 100 that one connection is read for: a pull request with more than 10,000
/// comments, reviews or deletion and dismissal events cannot be read.
const MAX_PAGES: usize = 100;

const QUERY: &str = "query ReviewLedger(
  $owner: String!, $name: String!, $n: Int!,
  $readComments: Boolean!, $readReviews: Boolean!, $readEvents: Boolean!,
  $commentCursor: String, $reviewCursor: String, $eventCursor: String
) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $n) {
      comments(first: 100, after: $commentCursor) @include(if: $readComments) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id body createdAt updatedAt author { ...Identity } lastEditedAt editor { ...Identity }
          userContentEdits(first: 100) { ...History }
        }
      }
      reviews(first: 100, after: $reviewCursor) @include(if: $readReviews) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id author { ...Identity } state isMinimized lastEditedAt editor { ...Identity }
          userContentEdits(first: 100) { ...History }
        }
      }
      timelineItems(first: 100, after: $eventCursor,
        itemTypes: [COMMENT_DELETED_EVENT, REVIEW_DISMISSED_EVENT]) @include(if: $readEvents) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on CommentDeletedEvent { actor { ...Identity } deletedCommentAuthor { ...Identity } }
          ... on ReviewDismissedEvent { actor { ...Identity } review { id author { ...Identity } } }
        }
      }
    }
  }
}
fragment Identity on Actor { login __typename }
fragment History on UserContentEditConnection {
  pageInfo { hasNextPage endCursor }
  nodes { editor { ...Identity } }
}";

/// A GitHub identity, with the kind of account identified by GitHub.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ReviewActor {
    pub login: String,
    #[serde(rename = "__typename", deserialize_with = "is_bot")]
    pub is_bot: bool,
}

fn is_bot<'de, D: Deserializer<'de>>(source: D) -> Result<bool, D::Error> {
    Ok(String::deserialize(source)? == "Bot")
}

impl ReviewActor {
    /// GraphQL may omit the suffix present in the REST App login.
    fn bot_login(&self) -> Option<String> {
        let login = self.login.to_ascii_lowercase();
        self.is_bot.then(|| {
            if login.ends_with("[bot]") {
                login
            } else {
                format!("{login}[bot]")
            }
        })
    }

    fn is_same_bot(&self, login: &str) -> bool {
        self.bot_login().is_some_and(|actor| actor == login)
    }
}

/// The type of change GitHub reported for a bot artifact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewChangeKind {
    CommentDeleted,
    ReviewDismissed,
    CommentEdited,
    ReviewEdited,
    ReviewMinimized,
}

/// A change to an artifact associated with a bot, with the actor when GitHub can name it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewChange {
    pub login: String,
    pub actor: Option<ReviewActor>,
    pub kind: ReviewChangeKind,
}

/// Evidence of bot activity and changes to it across the entire pull request.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ReviewLedger {
    /// The login of each comment and each submitted review of a bot.
    pub bot_activity: Vec<String>,
    pub changes: Vec<ReviewChange>,
}

#[derive(Default)]
pub(super) struct Ledger {
    pub facts: ReviewLedger,
    pub comments: Markers,
    dismissed_reviews: Vec<(String, String)>,
    dismissals: HashSet<String>,
}

#[derive(Deserialize)]
struct Data {
    repository: Repository,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    pull_request: Pull,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pull {
    comments: Option<Page<Comment>>,
    reviews: Option<Page<Review>>,
    timeline_items: Option<Page<Event>>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Page<T> {
    page_info: PageInfo,
    nodes: Vec<T>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Review {
    id: String,
    author: Option<ReviewActor>,
    state: String,
    is_minimized: bool,
    last_edited_at: Option<String>,
    editor: Option<ReviewActor>,
    user_content_edits: Page<Edit>,
}

#[derive(Deserialize)]
struct Dismissed {
    id: String,
    author: Option<ReviewActor>,
}

#[derive(Deserialize)]
#[serde(tag = "__typename", rename_all_fields = "camelCase")]
enum Event {
    CommentDeletedEvent {
        actor: Option<ReviewActor>,
        deleted_comment_author: Option<ReviewActor>,
    },
    ReviewDismissedEvent {
        actor: Option<ReviewActor>,
        review: Option<Dismissed>,
    },
}

#[derive(Default)]
struct Cursor {
    cursor: Option<String>,
    done: bool,
}

impl Cursor {
    fn take<T>(&mut self, page: Option<Page<T>>) -> Result<Vec<T>, Error> {
        if self.done {
            return Ok(Vec::new());
        }
        let page = page.ok_or_else(|| Error::Json("a review ledger page was omitted".into()))?;
        if page.page_info.has_next_page {
            let next = page
                .page_info
                .end_cursor
                .filter(|next| !next.is_empty() && Some(next) != self.cursor.as_ref())
                .ok_or_else(|| Error::Json("a review ledger page has no new cursor".into()))?;
            self.cursor = Some(next);
        } else {
            self.done = true;
        }
        Ok(page.nodes)
    }
}

impl Ledger {
    fn change(&mut self, login: String, actor: Option<ReviewActor>, kind: ReviewChangeKind) {
        self.facts.changes.push(ReviewChange { login, actor, kind });
    }

    fn comment(
        &mut self,
        gh: &dyn Gh,
        mut comment: Comment,
        reviewers: &[Reviewer],
    ) -> Result<(), Error> {
        self.comments.request(&comment);
        // User-authored state can never attest a review.
        let Some(login) = comment.author.as_ref().and_then(ReviewActor::bot_login) else {
            return Ok(());
        };
        self.facts.bot_activity.push(login.clone());
        let last = comment.last_edited_at.is_some().then(|| Edit {
            editor: comment.editor.take(),
        });
        let history = std::mem::take(&mut comment.user_content_edits);
        match edits::by_another(gh, &comment.id, &login, last, history)? {
            Some(edit) => self.change(login, edit.editor, ReviewChangeKind::CommentEdited),
            None => self.comments.state(&comment, &login, reviewers),
        }
        Ok(())
    }

    fn review(&mut self, gh: &dyn Gh, review: Review) -> Result<(), Error> {
        let Some(login) = review.author.as_ref().and_then(ReviewActor::bot_login) else {
            return Ok(());
        };
        if review.state == "PENDING" {
            return Ok(());
        }
        self.facts.bot_activity.push(login.clone());
        if review.is_minimized {
            self.change(login.clone(), None, ReviewChangeKind::ReviewMinimized);
        }
        let editor = review.editor;
        let last = review.last_edited_at.is_some().then_some(Edit { editor });
        let history = review.user_content_edits;
        if let Some(edit) = edits::by_another(gh, &review.id, &login, last, history)? {
            self.change(login.clone(), edit.editor, ReviewChangeKind::ReviewEdited);
        }
        if review.state == "DISMISSED" {
            self.dismissed_reviews.push((review.id, login));
        }
        Ok(())
    }

    /// An event that GitHub cannot tie to an author says nothing about any reviewer, and it is
    /// there for good: it is left out, so that it blocks nothing.
    fn event(&mut self, event: Event) {
        match event {
            Event::CommentDeletedEvent {
                actor,
                deleted_comment_author,
            } => {
                if let Some(login) = deleted_comment_author.and_then(|a| a.bot_login()) {
                    self.change(login, actor, ReviewChangeKind::CommentDeleted);
                }
            }
            Event::ReviewDismissedEvent { actor, review } => {
                let Some(Dismissed {
                    id,
                    author: Some(author),
                }) = review
                else {
                    return;
                };
                self.dismissals.insert(id);
                if let Some(login) = author.bot_login() {
                    self.change(login, actor, ReviewChangeKind::ReviewDismissed);
                }
            }
        }
    }

    fn finish(mut self) -> Self {
        for (id, login) in std::mem::take(&mut self.dismissed_reviews) {
            if !self.dismissals.contains(&id) {
                self.change(login, None, ReviewChangeKind::ReviewDismissed);
            }
        }
        self
    }
}

/// Read each connection to its end. Incomplete ledgers must never be used as evidence.
pub(super) fn read(gh: &dyn Gh, link: &PullLink, reviewers: &[Reviewer]) -> Result<Ledger, Error> {
    let mut ledger = Ledger::default();
    let (mut comments, mut reviews, mut events) =
        (Cursor::default(), Cursor::default(), Cursor::default());
    for _ in 0..MAX_PAGES {
        let variables = json!({
            "owner": link.owner, "name": link.repo, "n": link.number,
            "readComments": !comments.done, "readReviews": !reviews.done, "readEvents": !events.done,
            "commentCursor": comments.cursor, "reviewCursor": reviews.cursor, "eventCursor": events.cursor,
        });
        let data: Data = serde_json::from_value(graphql(gh, QUERY, &variables)?)
            .map_err(|error| Error::Json(error.to_string()))?;
        let pull = data.repository.pull_request;
        for comment in comments.take(pull.comments)? {
            ledger.comment(gh, comment, reviewers)?;
        }
        for review in reviews.take(pull.reviews)? {
            ledger.review(gh, review)?;
        }
        for event in events.take(pull.timeline_items)? {
            ledger.event(event);
        }
        if comments.done && reviews.done && events.done {
            return Ok(ledger.finish());
        }
    }
    Err(Error::Json(format!(
        "the review ledger exceeds {MAX_PAGES} pages"
    )))
}
