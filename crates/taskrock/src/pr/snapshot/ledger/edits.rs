//! Who edited a record of an App: every entry of its edit history, not only the last one, so
//! that a later edit by the App cannot hide the edit of someone else.

use serde::Deserialize;
use serde_json::json;

use super::{Cursor, MAX_PAGES, Page, ReviewActor};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::graphql;

const QUERY: &str = "query ReviewEdits($id: ID!, $cursor: String) {
  node(id: $id) {
    ... on IssueComment { userContentEdits(first: 100, after: $cursor) { ...History } }
    ... on PullRequestReview { userContentEdits(first: 100, after: $cursor) { ...History } }
  }
}
fragment History on UserContentEditConnection {
  pageInfo { hasNextPage endCursor }
  nodes { editor { login __typename } }
}";

/// One entry of the edit history of a comment or a review. GitHub lists its creation too.
#[derive(Default, Deserialize)]
pub(in crate::pr::snapshot) struct Edit {
    pub editor: Option<ReviewActor>,
}

#[derive(Deserialize)]
struct Data {
    node: Node,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Node {
    user_content_edits: Page<Edit>,
}

impl Edit {
    fn is_by(&self, login: &str) -> bool {
        self.editor
            .as_ref()
            .is_some_and(|editor| editor.is_same_bot(login))
    }
}

/// An edit of the record `id` that the App `login` did not make: the last edit, or any entry of
/// the history, whose pages after `first` are read here. An editor that GitHub does not name is
/// not the App.
pub(super) fn by_another(
    gh: &dyn Gh,
    id: &str,
    login: &str,
    last: Option<Edit>,
    first: Page<Edit>,
) -> Result<Option<Edit>, Error> {
    if let Some(edit) = last.filter(|edit| !edit.is_by(login)) {
        return Ok(Some(edit));
    }
    let mut cursor = Cursor::default();
    let mut page = first;
    for _ in 0..MAX_PAGES {
        let edits = cursor.take(Some(page))?;
        if let Some(edit) = edits.into_iter().find(|edit| !edit.is_by(login)) {
            return Ok(Some(edit));
        }
        if cursor.done {
            return Ok(None);
        }
        let variables = json!({"id": id, "cursor": cursor.cursor});
        let data: Data = serde_json::from_value(graphql(gh, QUERY, &variables)?)
            .map_err(|error| Error::Json(error.to_string()))?;
        page = data.node.user_content_edits;
    }
    Err(Error::Json(format!(
        "an edit history exceeds {MAX_PAGES} pages"
    )))
}
