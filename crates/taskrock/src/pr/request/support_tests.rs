use serde_json::{Value, json};

use crate::gh::{FAKE_DATE, FakeGh, included};
use crate::link::PullLink;
use crate::pr::snapshot::case_tests::{EMPTY_SUITES, ledger_comment, ledger_page};

pub(super) const HEAD: &str = "0123456789abcdef0123456789abcdef01234567";
pub(super) const OLD: &str = "fedcba9876543210fedcba9876543210fedcba98";
pub(super) const CODEX: &str = "chatgpt-codex-connector[bot]";
pub(super) const LONG_AGO: &str = "2026-01-01T00:00:00Z";
pub(super) const FAR_AHEAD: &str = "2099-01-01T00:00:00Z";

pub(super) struct Scene {
    pub head: &'static str,
    pub draft: bool,
    pub comments: Vec<Value>,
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
        let repo = json!({"full_name":"tailrocks/taskrock","default_branch":"main"});
        let pull = json!({"number":5,"node_id":"PR_5","state":"open","merged":false,
            "draft":self.draft,"body":"Closes #5","mergeable":true,"mergeable_state":"clean",
            "base":{"ref":"main","repo":repo},"head":{"ref":"feat/issue-5","sha":self.head,"repo":repo}});
        let graph = json!({"data":{"repository":{"mergeQueue":null,"pullRequest":{
            "mergeQueueEntry":null,"reviewThreads":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}}});
        let gh = match &self.config {
            Some(text) => FakeGh::new().ok("contents/taskrock.toml", text),
            None => FakeGh::new().fail("contents/taskrock.toml", "gh: Not Found (HTTP 404)"),
        }
        .ok("pulls/5/reviews", "[[]]");
        let gh = if self.unreadable {
            gh.fail("graphql", "gh: Server Error (HTTP 500)")
        } else {
            gh.ok("graphql", &self.ledger())
        };
        gh.ok("check-runs", r#"{"total_count":0,"check_runs":[]}"#)
            .ok("check-runs", r#"{"total_count":0,"check_runs":[]}"#)
            .ok("check-suites", EMPTY_SUITES)
            .ok("/status", r#"{"total_count":0,"statuses":[]}"#)
            .ok("rules/branches", "[[]]")
            .ok("pulls/5", &included(FAKE_DATE, &pull.to_string()))
            .ok("graphql", &graph.to_string())
            .ok("issues/5/comments", r#"{"id":1}"#)
    }

    fn ledger(&self) -> String {
        let comments: Vec<_> = self.comments.iter().map(ledger_comment).collect();
        let reviews: Vec<_> = self.comments.iter().filter_map(|comment| {
            let body = comment["body"].as_str()?;
            let state = body.split_once("<!-- codex-review-state:v1 ")?.1.split_once(" -->")?.0;
            let state: Value = serde_json::from_str(state).ok()?;
            let head = state["code_review"]["commit_sha"].as_str()?;
            Some(json!({"id":"R","body":"<!-- codex-review-receipt:v1 -->",
                "author":{"login":"chatgpt-codex-connector","__typename":"Bot"},"commit":{"oid":head},
                "state":"COMMENTED","isMinimized":false,"lastEditedAt":null,"editor":null,"comments":{"totalCount":1}}))
        }).collect();
        ledger_page(&comments, if self.receipt { &reviews } else { &[] }, &[]).to_string()
    }
}

pub(super) fn asked(head: &str, login: &str, at: &str) -> Value {
    json!({"body":format!("@codex review\n\n{}", super::request_marker(head, login)),
        "created_at":at,"updated_at":at,"user":{"login":"the-shared-agent"}})
}

pub(super) fn posts(gh: &FakeGh) -> Vec<String> {
    gh.calls()
        .into_iter()
        .filter_map(|(args, input)| {
            let body: Value = serde_json::from_str(&input?).ok()?;
            args.contains("-X POST")
                .then(|| body["body"].as_str().map(str::to_owned))?
        })
        .collect()
}

pub(super) fn run(
    scene: &Scene,
    again: bool,
) -> (FakeGh, Result<super::Outcome, crate::error::Error>) {
    let gh = scene.gh();
    let result = super::execute(
        &gh,
        &PullLink {
            owner: "tailrocks".into(),
            repo: "taskrock".into(),
            number: 5,
        },
        again,
    );
    (gh, result)
}
