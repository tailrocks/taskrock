//! The recorded replies of one pull request, for the tests of the snapshot.

use std::path::PathBuf;

use serde_json::json;

use crate::gh::{FAKE_DATE, FakeGh, included};
use crate::link::PullLink;

/// The replies of one pull request of tailrocks/velnor-new, in the order of `read`.
pub(crate) struct Case {
    pub(crate) number: u64,
    pub pull: String,
    pub checks: String,
    pub status: String,
    pub reviews: String,
    pub rules: Result<String, String>,
    pub comments: String,
    /// The last edits of the comments, when a test needs other than `edits`.
    pub edits: Option<String>,
    pub graphs: Vec<String>,
    /// The `Date` header of the reply to the read of the pull request.
    pub date: String,
}

fn fixture(part: &str, name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("fixtures/pr")
        .join(format!("{part}-{name}.json"));
    std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

impl Case {
    /// The fixtures of pull request `number`, with the rules of `main`.
    pub(crate) fn recorded(number: u64) -> Self {
        let n = number.to_string();
        Self {
            number,
            pull: fixture("pull", &n),
            checks: fixture("checks", &n),
            status: fixture("status", &n),
            reviews: fixture("reviews", &n),
            rules: Ok(fixture("rules", "main")),
            comments: fixture("comments", &n),
            edits: None,
            graphs: vec![fixture("threads", &n)],
            date: FAKE_DATE.to_owned(),
        }
    }

    pub(crate) fn link(&self) -> PullLink {
        PullLink {
            owner: "tailrocks".into(),
            repo: "velnor-new".into(),
            number: self.number,
        }
    }

    /// A `FakeGh` with these replies. A longer path comes before a shorter one.
    pub(crate) fn gh(&self) -> FakeGh {
        let n = self.number;
        let gh = FakeGh::new()
            .ok(&format!("pulls/{n}/reviews"), &self.reviews)
            .ok(&format!("issues/{n}/comments"), &self.comments)
            .ok("check-runs", &self.checks)
            .ok("/status", &self.status);
        let gh = match &self.rules {
            Ok(rules) => gh.ok("rules/branches", rules),
            Err(stderr) => gh.fail("rules/branches", stderr),
        };
        let gh = match self.edits() {
            Some(edits) => gh.ok("graphql", &edits),
            None => gh,
        };
        let gh = self
            .graphs
            .iter()
            .fold(gh, |gh, graph| gh.ok("graphql", graph));
        gh.ok(&format!("pulls/{n}"), &included(&self.date, &self.pull))
    }
}

/// One page of the GraphQL answer with `threads` resolved threads.
pub(crate) fn page(threads: usize, next: Option<&str>, comments: u64) -> String {
    let node = json!({"id": "T", "isResolved": true, "comments": {"totalCount": comments, "nodes": [
        {"databaseId": 7, "url": "u", "body": "b", "author": {"login": "bot", "__typename": "Bot"}}]}});
    let info = json!({"hasNextPage": next.is_some(), "endCursor": next});
    json!({"data": {"repository": {"mergeQueue": null, "pullRequest": {"mergeQueueEntry": null,
        "reviewThreads": {"pageInfo": info, "nodes": vec![node; threads]}}}}})
    .to_string()
}

/// `page` with a merge queue and the pull request queued at position 2.
pub(super) fn queued(page: &str) -> String {
    let mut answer: serde_json::Value = serde_json::from_str(page).expect("a page is JSON");
    let repository = &mut answer["data"]["repository"];
    repository["mergeQueue"] = json!({"id": "MQ"});
    repository["pullRequest"]["mergeQueueEntry"] = json!({"state": "QUEUED", "position": 2});
    answer.to_string()
}

impl Case {
    /// The reply to the read of the last edits of the comments, when `read` makes it.
    fn edits(&self) -> Option<String> {
        let pages: Vec<Vec<serde_json::Value>> = serde_json::from_str(&self.comments).ok()?;
        let comments: Vec<_> = pages.into_iter().flatten().collect();
        self.edits
            .clone()
            .filter(|_| has_app_state(&comments))
            .or_else(|| edits_for(&comments))
    }
}

/// Whether an App has a review state in `comments`: then `read` asks who edited them last.
fn has_app_state(comments: &[serde_json::Value]) -> bool {
    comments.iter().any(|c| {
        let login = c["user"]["login"].as_str().unwrap_or("");
        c["body"]
            .as_str()
            .unwrap_or("")
            .contains("codex-review-state:v1")
            && login.ends_with("[bot]")
    })
}

/// The reply of GitHub to that read, when `read` makes it: every comment edited by its author.
pub(crate) fn edits_for(comments: &[serde_json::Value]) -> Option<String> {
    has_app_state(comments).then(|| {
        let nodes: Vec<_> = comments
            .iter()
            .map(|c| {
                edited_by_author(
                    c["id"].as_u64().unwrap_or(0),
                    c["user"]["login"].as_str().unwrap_or(""),
                )
            })
            .collect();
        edits_page(&nodes)
    })
}

/// `comments` with the `id` that GitHub gives each one, by position where a test left it out.
pub(crate) fn with_ids(comments: &[serde_json::Value]) -> Vec<serde_json::Value> {
    let numbered = comments.iter().enumerate();
    numbered
        .map(|(i, c)| {
            let mut c = c.clone();
            c["id"] = c.get("id").cloned().unwrap_or_else(|| json!(i + 1));
            c
        })
        .collect()
}

/// The node of one comment that its author, `login` as REST writes it, edited.
pub(crate) fn edited_by_author(id: u64, login: &str) -> serde_json::Value {
    let editor = json!({"login": login.trim_end_matches("[bot]"),
        "__typename": if login.ends_with("[bot]") { "Bot" } else { "User" }});
    json!({"databaseId": id, "lastEditedAt": "2026-11-27T20:35:55Z", "editor": editor})
}

/// The answer of the query of the last edits, with `nodes` as its only page.
pub(crate) fn edits_page(nodes: &[serde_json::Value]) -> String {
    json!({"data": {"repository": {"pullRequest": {"comments": {
        "pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": nodes}}}}})
    .to_string()
}
