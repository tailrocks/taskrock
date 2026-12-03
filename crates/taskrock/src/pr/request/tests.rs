//! Tests of `pr request-review` against a scripted `gh`: a request is posted once for a head
//! and a reviewer, and only `--again` asks a stuck review once more.

use serde_json::{Value, json};

use super::{execute, request_marker};
use crate::error::Error;
use crate::gh::{FAKE_DATE, FakeGh, included};
use crate::link::PullLink;
use crate::pr::snapshot::case_tests::{EMPTY_SUITES, ledger_comment, ledger_page};

mod stuck;

pub(super) const HEAD: &str = "0123456789abcdef0123456789abcdef01234567";
pub(super) const OLD: &str = "fedcba9876543210fedcba9876543210fedcba98";
pub(super) const CODEX: &str = "chatgpt-codex-connector[bot]";
pub(super) const LONG_AGO: &str = "2026-01-01T00:00:00Z";
pub(super) const FAR_AHEAD: &str = "2099-01-01T00:00:00Z";

fn link() -> PullLink {
    PullLink {
        owner: "tailrocks".into(),
        repo: "taskrock".into(),
        number: 5,
    }
}

/// A pull request at `head` whose issue comments are `comments`, as one read answers it.
pub(super) struct Scene {
    pub head: &'static str,
    pub draft: bool,
    pub comments: Vec<Value>,
    /// The read of the comments fails.
    pub unreadable: bool,
    pub config: Option<String>,
    pub receipt: bool,
}

impl Scene {
    pub(super) fn at(head: &'static str, comments: Vec<Value>) -> Self {
        Self {
            head,
            draft: false,
            comments,
            unreadable: false,
            config: None,
            receipt: true,
        }
    }

    fn gh(&self) -> FakeGh {
        let repo = json!({"full_name": "tailrocks/taskrock", "default_branch": "main"});
        let pull = json!({"number": 5, "node_id": "PR_5", "state": "open", "merged": false,
            "draft": self.draft, "body": "Closes #5", "mergeable": true,
            "mergeable_state": "clean", "base": {"ref": "main", "repo": repo},
            "head": {"ref": "feat/issue-5", "sha": self.head, "repo": repo}});
        let graph = json!({"data": {"repository": {"mergeQueue": null, "pullRequest": {
            "mergeQueueEntry": null, "reviewThreads": {
                "pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": []}}}}});
        let gh = match &self.config {
            Some(text) => FakeGh::new().ok("contents/taskrock.toml", text),
            None => FakeGh::new().fail("contents/taskrock.toml", "gh: Not Found (HTTP 404)"),
        };
        let gh = gh.ok("pulls/5/reviews", "[[]]");
        let gh = if self.unreadable {
            gh.fail("graphql", "gh: Server Error (HTTP 500)")
        } else {
            gh.ok("graphql", &self.ledger())
        };
        gh.ok("check-runs", r#"{"total_count":0,"check_runs":[]}"#)
            .ok("check-suites", EMPTY_SUITES)
            .ok("/status", r#"{"total_count":0,"statuses":[]}"#)
            .ok("rules/branches", "[[]]")
            .ok("pulls/5", &included(FAKE_DATE, &pull.to_string()))
            .ok("graphql", &graph.to_string())
            .ok("issues/5/comments", r#"{"id":1}"#)
    }

    fn ledger(&self) -> String {
        let comments: Vec<_> = self.comments.iter().map(ledger_comment).collect();
        let reviews: Vec<_> = self
            .comments
            .iter()
            .filter_map(|comment| {
                let body = comment["body"].as_str()?;
                let state = body
                    .split_once("<!-- codex-review-state:v1 ")?
                    .1
                    .split_once(" -->")?
                    .0;
                let state: Value = serde_json::from_str(state).ok()?;
                let head = state["code_review"]["commit_sha"].as_str()?;
                Some(json!({"id":"R", "body":"<!-- codex-review-receipt:v1 -->",
                "author":{"login":"chatgpt-codex-connector", "__typename":"Bot"},
                "commit":{"oid":head}, "state":"COMMENTED", "isMinimized":false,
                "lastEditedAt":null, "editor":null, "comments":{"totalCount":1}}))
            })
            .collect();
        ledger_page(&comments, if self.receipt { &reviews } else { &[] }, &[]).to_string()
    }
}

/// The comment of a request for `head` of `login`, written at `at`.
pub(super) fn asked(head: &str, login: &str, at: &str) -> Value {
    json!({"body": format!("@codex review\n\n{}", request_marker(head, login)),
        "created_at": at, "updated_at": at, "user": {"login": "the-shared-agent"}})
}

/// The bodies that were posted as issue comments.
pub(super) fn posts(gh: &FakeGh) -> Vec<String> {
    let posted = |(args, input): (String, Option<String>)| {
        let body: Value = serde_json::from_str(&input?).ok()?;
        args.contains("-X POST")
            .then(|| body["body"].as_str().map(str::to_owned))?
    };
    gh.calls().into_iter().filter_map(posted).collect()
}

pub(super) fn run(scene: &Scene, again: bool) -> (FakeGh, Result<super::Outcome, Error>) {
    let gh = scene.gh();
    let result = execute(&gh, &link(), again);
    (gh, result)
}

#[test]
fn request_review_asks_once_for_a_head_and_a_reviewer() {
    let (gh, result) = run(&Scene::at(HEAD, vec![]), false);
    assert_eq!(result.expect("asked").code, 0);
    let bodies = posts(&gh);
    assert_eq!(bodies.len(), 1, "{bodies:?}");
    assert!(bodies[0].starts_with("@codex review\n\n"));
    assert!(bodies[0].contains(&request_marker(HEAD, CODEX)));
    // The second run reads the comment that the first run posted: nothing is posted again.
    let comment =
        json!({"body": bodies[0], "created_at": FAR_AHEAD, "user": {"login": "the-shared-agent"}});
    let (gh, result) = run(&Scene::at(HEAD, vec![comment]), false);
    let outcome = result.expect("already asked");
    assert_eq!(outcome.code, 0);
    assert!(
        outcome.lines[0].contains("was asked for 0123456 already"),
        "{:?}",
        outcome.lines
    );
    assert_eq!(posts(&gh), Vec::<String>::new());
}

#[test]
fn request_review_asks_again_for_a_new_head() {
    let before = asked(OLD, CODEX, FAR_AHEAD);
    let (gh, result) = run(&Scene::at(HEAD, vec![before]), false);
    result.expect("asked");
    assert_eq!(posts(&gh).len(), 1);
}

#[test]
fn request_review_a_request_for_another_reviewer_does_not_count() {
    let other = asked(HEAD, "other[bot]", FAR_AHEAD);
    let (gh, result) = run(&Scene::at(HEAD, vec![other]), false);
    result.expect("asked");
    assert_eq!(posts(&gh).len(), 1);
}
