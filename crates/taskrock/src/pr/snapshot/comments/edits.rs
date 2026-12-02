//! Who wrote the body of a comment last. REST has no field for it, and anyone with write access
//! to the repository can edit the comment of a bot, so the author of a comment says nothing
//! about its text once it was edited. GraphQL has `lastEditedAt` and `editor`.

use std::collections::HashMap;

use serde::Deserialize;
use serde_json::json;

use crate::error::Error;
use crate::gh::Gh;
use crate::github::graphql;
use crate::link::PullLink;

/// How many pages of 100 comments are read.
const MAX_PAGES: usize = 10;

const QUERY: &str = "query($owner: String!, $name: String!, $n: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $n) {
      comments(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { databaseId lastEditedAt editor { login __typename } }
      }
    }
  }
}";

/// The last edit of one comment: `None` when it was never edited.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Edit {
    Never,
    /// The comment was edited and GitHub names the actor, `login` as GraphQL writes it. `app`
    /// says the actor is an App.
    By {
        login: String,
        app: bool,
    },
    /// The comment was edited and GitHub names nobody, for example a deleted account.
    Unknown,
}

impl Edit {
    /// Whether the last writer of the body is the App that GitHub gave as the author, whose
    /// REST login is `author` (`name[bot]`). GraphQL writes the same App as `name`.
    pub(super) fn is_written_by(&self, author: &str) -> bool {
        let bare = |login: &str| {
            let lower = login.to_ascii_lowercase();
            lower.strip_suffix("[bot]").unwrap_or(&lower).to_owned()
        };
        match self {
            Self::Never => true,
            Self::By { login, app } => *app && bare(login) == bare(author),
            Self::Unknown => false,
        }
    }

    /// Who edited the comment, for a message.
    pub(super) fn editor(&self) -> &str {
        match self {
            Self::By { login, .. } => login,
            Self::Never | Self::Unknown => "an unknown account",
        }
    }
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
struct Pull {
    comments: Comments,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Comments {
    page_info: PageInfo,
    nodes: Vec<Node>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    database_id: u64,
    last_edited_at: Option<String>,
    editor: Option<Actor>,
}

#[derive(Deserialize)]
struct Actor {
    login: String,
    #[serde(rename = "__typename")]
    typename: String,
}

/// The last edit of every comment of the pull request, by the database id of the comment. A
/// comment that the pages did not reach is not in the map, and the caller trusts none of those.
pub(super) fn read(gh: &dyn Gh, link: &PullLink) -> Result<HashMap<u64, Edit>, Error> {
    let mut edits = HashMap::new();
    let mut cursor: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let variables =
            json!({"owner": link.owner, "name": link.repo, "n": link.number, "cursor": cursor});
        let data: Data = serde_json::from_value(graphql(gh, QUERY, &variables)?)
            .map_err(|error| Error::Json(error.to_string()))?;
        let comments = data.repository.pull_request.comments;
        for node in comments.nodes {
            let edit = match (node.last_edited_at, node.editor) {
                (None, _) => Edit::Never,
                (Some(_), Some(actor)) => Edit::By {
                    app: actor.typename == "Bot",
                    login: actor.login,
                },
                (Some(_), None) => Edit::Unknown,
            };
            edits.insert(node.database_id, edit);
        }
        match comments
            .page_info
            .end_cursor
            .filter(|_| comments.page_info.has_next_page)
        {
            Some(next) => cursor = Some(next),
            None => return Ok(edits),
        }
    }
    Ok(edits)
}
