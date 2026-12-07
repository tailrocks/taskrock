//! The GitHub records used to establish and verify independent review.

use std::collections::HashSet;

use serde::{Deserialize, Deserializer};
use serde_json::json;

use super::comments::{Comment, Markers};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::graphql;
use crate::link::PullLink;

#[cfg(test)]
mod tests;

const MAX_PAGES: usize = 10;
const RECEIPT_MARKER: &str = "<!-- codex-review-receipt:v1 -->";

const QUERY: &str = "query ReviewLedger(
  $owner: String!, $name: String!, $n: Int!,
  $readComments: Boolean!, $readReviews: Boolean!, $readEvents: Boolean!,
  $commentCursor: String, $reviewCursor: String, $eventCursor: String
) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $n) {
      comments(first: 100, after: $commentCursor) @include(if: $readComments) {
        pageInfo { hasNextPage endCursor }
        nodes { body createdAt updatedAt author { ...Identity } lastEditedAt editor { ...Identity } }
      }
      reviews(first: 100, after: $reviewCursor) @include(if: $readReviews) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id body author { ...Identity } commit { oid } state isMinimized
          lastEditedAt editor { ...Identity } comments(first: 1) { totalCount }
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
fragment Identity on Actor { login __typename }";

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

/// A submitted bot review. A receipt marks the review the bot submitted for a specific commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewReceipt {
    pub id: String,
    pub login: String,
    pub head: Option<String>,
    pub inline_comments: u64,
    pub is_receipt: bool,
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
    pub bot_comments: Vec<String>,
    pub receipts: Vec<ReviewReceipt>,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    page_info: PageInfo,
    nodes: Vec<T>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Review {
    id: String,
    body: String,
    author: Option<ReviewActor>,
    commit: Option<Commit>,
    state: String,
    is_minimized: bool,
    last_edited_at: Option<String>,
    editor: Option<ReviewActor>,
    comments: ReviewComments,
}

#[derive(Deserialize)]
struct Commit {
    oid: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReviewComments {
    total_count: u64,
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

    fn comment(&mut self, comment: Comment) {
        self.comments.request(&comment);
        let Some(author) = &comment.author else {
            return;
        };
        let Some(login) = author.bot_login() else {
            // User-authored state can never attest a review.
            return;
        };
        self.facts.bot_comments.push(login.clone());
        if comment.last_edited_at.is_some()
            && !comment
                .editor
                .as_ref()
                .is_some_and(|editor| editor.is_same_bot(&login))
        {
            self.change(login, comment.editor, ReviewChangeKind::CommentEdited);
        } else {
            self.comments.state(&comment, &login);
        }
    }

    fn review(&mut self, review: Review) {
        let Some(login) = review.author.as_ref().and_then(ReviewActor::bot_login) else {
            return;
        };
        if review.state == "PENDING" {
            return;
        }
        self.facts.receipts.push(ReviewReceipt {
            id: review.id.clone(),
            login: login.clone(),
            head: review.commit.map(|commit| commit.oid),
            inline_comments: review.comments.total_count,
            is_receipt: review
                .body
                .lines()
                .any(|line| line.trim() == RECEIPT_MARKER),
        });
        if review.state == "DISMISSED" {
            self.dismissed_reviews.push((review.id, login.clone()));
        }
        if review.is_minimized {
            self.change(login.clone(), None, ReviewChangeKind::ReviewMinimized);
        }
        if review.last_edited_at.is_some()
            && !review
                .editor
                .as_ref()
                .is_some_and(|editor| editor.is_same_bot(&login))
        {
            self.change(login, review.editor, ReviewChangeKind::ReviewEdited);
        }
    }

    fn event(&mut self, event: Event) -> Result<(), Error> {
        match event {
            Event::CommentDeletedEvent {
                actor,
                deleted_comment_author,
            } => {
                let author = deleted_comment_author
                    .ok_or_else(|| Error::Json("a comment deletion has no author".into()))?;
                if let Some(login) = author.bot_login() {
                    self.change(login, actor, ReviewChangeKind::CommentDeleted);
                }
            }
            Event::ReviewDismissedEvent { actor, review } => {
                let review =
                    review.ok_or_else(|| Error::Json("a dismissal has no review".into()))?;
                self.dismissals.insert(review.id);
                let author = review
                    .author
                    .ok_or_else(|| Error::Json("a dismissed review has no author".into()))?;
                if let Some(login) = author.bot_login() {
                    self.change(login, actor, ReviewChangeKind::ReviewDismissed);
                }
            }
        }
        Ok(())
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
pub(super) fn read(gh: &dyn Gh, link: &PullLink) -> Result<Ledger, Error> {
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
            ledger.comment(comment);
        }
        for review in reviews.take(pull.reviews)? {
            ledger.review(review);
        }
        for event in events.take(pull.timeline_items)? {
            ledger.event(event)?;
        }
        if comments.done && reviews.done && events.done {
            return Ok(ledger.finish());
        }
    }
    Err(Error::Json(format!(
        "the review ledger exceeds {MAX_PAGES} pages"
    )))
}
