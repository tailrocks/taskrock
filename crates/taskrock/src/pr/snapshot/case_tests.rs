//! The recorded replies of one pull request, for the tests of the snapshot.

use std::path::PathBuf;

use serde_json::json;

use crate::config::{self, Reviewer};
use crate::gh::{FAKE_DATE, FakeGh, included};
use crate::link::PullLink;

/// The replies of one pull request of tailrocks/velnor-new, in the order of `read`.
pub(crate) struct Case {
    pub(crate) number: u64,
    pub pull: String,
    pub checks: String,
    pub suites: String,
    /// The events of the issue, read only when the head has a check suite.
    pub events: String,
    /// The reviewers whose state comments the read takes.
    pub reviewers: Vec<Reviewer>,
    pub status: String,
    pub reviews: String,
    pub rules: Result<String, String>,
    pub comments: String,
    /// Explicit ledger responses when a test needs other than comments from the fixture.
    pub ledger: Option<Vec<Result<String, String>>>,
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
            suites: EMPTY_SUITES.to_owned(),
            events: "[[]]".to_owned(),
            reviewers: config::default().review.independent.reviewers,
            status: fixture("status", &n),
            reviews: fixture("reviews", &n),
            rules: Ok(fixture("rules", "main")),
            comments: fixture("comments", &n),
            ledger: None,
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

    /// A `FakeGh` with these replies. A longer path comes before a shorter one. The check runs
    /// are read twice, so `checks` answers both reads.
    pub(crate) fn gh(&self) -> FakeGh {
        self.gh_reading(&[self.checks.clone(), self.checks.clone()])
    }

    /// A `FakeGh` as `gh`, whose check-run requests are answered by `checks` in turn.
    pub(crate) fn gh_reading(&self, checks: &[String]) -> FakeGh {
        let n = self.number;
        let gh = FakeGh::new()
            .ok(&format!("pulls/{n}/reviews"), &self.reviews)
            .ok("check-suites", &self.suites)
            .ok("/events", &self.events)
            .ok("/status", &self.status);
        let gh = checks.iter().fold(gh, |gh, page| gh.ok("check-runs", page));
        let gh = match &self.rules {
            Ok(rules) => gh.ok("rules/branches", rules),
            Err(stderr) => gh.fail("rules/branches", stderr),
        };
        let ledger = self.ledger.clone().unwrap_or_else(|| {
            let pages: Vec<Vec<serde_json::Value>> =
                serde_json::from_str(&self.comments).expect("comments are JSON");
            vec![Ok(ledger_for(
                &pages.into_iter().flatten().collect::<Vec<_>>(),
            ))]
        });
        let gh = ledger.into_iter().fold(gh, |gh, reply| match reply {
            Ok(page) => gh.ok("graphql", &page),
            Err(error) => gh.fail("graphql", &error),
        });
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

pub(crate) const EMPTY_SUITES: &str = r#"[{"total_count":0,"check_suites":[]}]"#;

/// Project recorded REST comments into ledger nodes. The fixture does not record editors.
pub(crate) fn ledger_for(comments: &[serde_json::Value]) -> String {
    let comments: Vec<_> = comments.iter().map(ledger_comment).collect();
    ledger_page(&comments, &[], &[]).to_string()
}

pub(crate) fn ledger_comment(comment: &serde_json::Value) -> serde_json::Value {
    let author = comment["user"]["login"].as_str().map(|login| {
        let is_bot = comment["user"]["type"]
            .as_str()
            .map_or_else(|| login.ends_with("[bot]"), |kind| kind == "Bot");
        json!({"login": login.trim_end_matches("[bot]"),
            "__typename": if is_bot { "Bot" } else { "User" }})
    });
    let created = comment["created_at"]
        .as_str()
        .unwrap_or("2026-11-26T19:50:26Z");
    let updated = comment["updated_at"].as_str().unwrap_or(created);
    json!({"id": "IC", "body": comment["body"].as_str().unwrap_or(""), "author": author,
        "createdAt": created, "updatedAt": updated, "lastEditedAt": null, "editor": null,
        "userContentEdits": history(&[], None)})
}

/// One page of an edit history, by these editors.
pub(crate) fn history(editors: &[serde_json::Value], next: Option<&str>) -> serde_json::Value {
    let nodes: Vec<_> = editors
        .iter()
        .map(|editor| json!({"editor": editor}))
        .collect();
    json!({"pageInfo": {"hasNextPage": next.is_some(), "endCursor": next}, "nodes": nodes})
}

/// One complete page for each of the ledger's three connections.
pub(crate) fn ledger_page(
    comments: &[serde_json::Value],
    reviews: &[serde_json::Value],
    events: &[serde_json::Value],
) -> serde_json::Value {
    let page = |nodes: &[serde_json::Value]| json!({"pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": nodes});
    json!({"data": {"repository": {"pullRequest": {
        "comments": page(comments), "reviews": page(reviews), "timelineItems": page(events)}}}})
}
