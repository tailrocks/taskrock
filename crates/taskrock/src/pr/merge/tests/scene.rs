//! The scripted pull request of the tests of `pr merge`.

use serde_json::json;

use crate::gh::{FAKE_DATE, FakeGh, included};
use crate::link::PullLink;
use crate::pr::snapshot::case_tests::{EMPTY_SUITES, ledger_comment, ledger_page};

pub(super) const HEAD: &str = "0123456789abcdef0123456789abcdef01234567";
pub(super) const OLD: &str = "fedcba9876543210fedcba9876543210fedcba98";
/// A config where one review of the Codex connector is required.
pub(super) fn required() -> String {
    let good = include_str!("../../../../fixtures/config-good.toml");
    good.replace("repos               = [\"velnor-new\"]", "repos = []")
}
/// A config where bot reviews are advisory: the owner chose `required = 0`.
pub(super) fn advisory() -> String {
    required().replace("required            = 1", "required            = 0")
}
/// A ruleset that makes a pull request wait for its review threads, and nothing else.
const RULES: &str =
    r#"[[{"type":"pull_request","parameters":{"required_review_thread_resolution":true}}]]"#;

pub(super) fn link() -> PullLink {
    PullLink {
        owner: "tailrocks".into(),
        repo: "taskrock".into(),
        number: 5,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Open,
    Merged,
    Fork,
    MergedFork,
}

#[derive(Clone)]
pub(super) struct Scene {
    pub queue: bool,
    /// The head commit of the pull request, with a PASS verdict.
    pub head: &'static str,
    pub kind: Kind,
    pub draft: bool,
    pub base: &'static str,
    pub passed: bool,
    pub codex_head: Option<&'static str>,
    /// `has_unresolved_findings` of the Codex state of `codex_head`.
    pub codex_findings: Option<bool>,
    pub codex_any_findings: Option<bool>,
    pub receipt_id: &'static str,
    /// The login that last edited the Codex state comment. `None`: the connector itself.
    pub codex_editor: Option<&'static str>,
    pub codex_deleted_by: Option<&'static str>,
    /// How many unresolved blocking threads of a bot the pull request has.
    pub threads: usize,
    /// The `taskrock.toml` of the owner, or none.
    pub config: Option<String>,
    /// The conclusion of the run of `Required`, or no run.
    pub check: Option<&'static str>,
}

impl Scene {
    pub(super) fn ready() -> Self {
        Self {
            queue: false,
            head: HEAD,
            kind: Kind::Open,
            draft: false,
            base: "main",
            passed: true,
            codex_head: None,
            codex_findings: None,
            codex_any_findings: None,
            receipt_id: "R",
            codex_editor: None,
            codex_deleted_by: None,
            threads: 0,
            config: None,
            check: Some("success"),
        }
    }

    fn pull(&self) -> String {
        let repo = |name: &str| json!({"full_name": name, "default_branch": "main"});
        let merged = matches!(self.kind, Kind::Merged | Kind::MergedFork);
        let head = if matches!(self.kind, Kind::Fork | Kind::MergedFork) {
            "someone/taskrock"
        } else {
            "tailrocks/taskrock"
        };
        json!({"number": 5, "node_id": "PR_5", "merged": merged, "draft": self.draft,
            "state": if merged { "closed" } else { "open" },
            "merge_commit_sha": "c0ffee0123456789c0ffee0123456789c0ffee01",
            "body": "Closes #5", "mergeable": true, "mergeable_state": "clean",
            "base": {"ref": self.base, "repo": repo("tailrocks/taskrock")},
            "head": {"ref": "feat/issue-5", "sha": self.head, "repo": repo(head)}})
        .to_string()
    }

    fn reviews(&self) -> String {
        let body = format!("Reviewer: reviewer\nVERDICT: PASS head={}", self.head);
        let notes = json!([{"body": body, "submitted_at": "2026-11-28T10:00:00Z", "user": {"login": "reviewer"}}]);
        if self.passed {
            json!([notes])
        } else {
            json!([[]])
        }
        .to_string()
    }

    fn comments(&self) -> String {
        let note = |sha: &str| {
            let state = json!({"code_review": {"commit_sha": sha, "status": "completed", "has_any_findings": false, "has_unresolved_findings": false},
                "security_review": {"commit_sha": sha, "status": "completed", "has_any_findings": false, "has_unresolved_findings": false}});
            let state = if let Some(found) = self.codex_findings {
                let mut state = state;
                state["code_review"]["has_unresolved_findings"] = json!(found);
                state
            } else {
                state
            };
            let state = if let Some(found) = self.codex_any_findings {
                let mut state = state;
                state["code_review"]["has_any_findings"] = json!(found);
                state
            } else {
                state
            };
            json!({"id": 11, "body": format!("<!-- codex-review-state:v1 {state} -->"),
                "created_at": "2026-11-28T10:00:00Z", "user": {"login": "chatgpt-codex-connector[bot]"}})
        };
        json!([self.codex_head.map(note).into_iter().collect::<Vec<_>>()]).to_string()
    }

    fn check_runs(&self) -> String {
        let run = |conclusion| json!({"id": 1, "name": "Required", "status": "completed", "conclusion": conclusion});
        let runs = json!(self.check.map(run).into_iter().collect::<Vec<_>>());
        json!({"total_count": runs.as_array().map_or(0, Vec::len), "check_runs": runs}).to_string()
    }

    fn graph(&self) -> String {
        let queue = self.queue.then(|| json!({"id": "MQ"}));
        let thread = json!({"id": "T", "isResolved": false, "comments": {"totalCount": 1, "nodes": [
            {"databaseId": 7, "url": "u", "body": "![P1 Badge](x) a finding",
                "author": {"login": "codex[bot]", "__typename": "Bot"}}]}});
        let nodes = vec![thread; self.threads];
        json!({"data": {"repository": {"mergeQueue": queue, "pullRequest": {
            "mergeQueueEntry": null, "reviewThreads": {
                "pageInfo": {"hasNextPage": false, "endCursor": null}, "nodes": nodes}}}}})
        .to_string()
    }

    fn ledger(&self) -> String {
        let comments: Vec<Vec<serde_json::Value>> =
            serde_json::from_str(&self.comments()).expect("scene comments are JSON");
        let mut comments: Vec<_> = comments.iter().flatten().map(ledger_comment).collect();
        if let (Some(editor), Some(comment)) = (self.codex_editor, comments.first_mut()) {
            comment["lastEditedAt"] = json!("2026-11-28T10:00:01Z");
            comment["editor"] = json!({"login": editor.trim_end_matches("[bot]"),
                "__typename": if editor.ends_with("[bot]") { "Bot" } else { "User" }});
        }
        let reviews: Vec<_> = self
            .codex_head
            .map(|head| {
                json!({
                    "id": self.receipt_id, "body": "<!-- codex-review-receipt:v1 -->",
                    "author": {"login": "chatgpt-codex-connector", "__typename": "Bot"},
                    "commit": {"oid": head}, "state": "COMMENTED", "isMinimized": false,
                    "lastEditedAt": null, "editor": null, "comments": {"totalCount": 1}
                })
            })
            .into_iter()
            .collect();
        let events: Vec<_> = self
            .codex_deleted_by
            .map(|login| {
                json!({
                    "__typename":"CommentDeletedEvent", "actor":{"login":login,"__typename":"User"},
                    "deletedCommentAuthor":{"login":"chatgpt-codex-connector","__typename":"Bot"}
                })
            })
            .into_iter()
            .collect();
        ledger_page(&comments, &reviews, &events).to_string()
    }

    /// The replies of one read of the pull request, after those of `gh`.
    fn reads(&self, gh: FakeGh, rules: &str) -> FakeGh {
        let gh = match &self.config {
            Some(text) => gh.ok("contents/taskrock.toml", text),
            None => gh.fail("contents/taskrock.toml", "gh: Not Found (HTTP 404)"),
        };
        let gh = gh
            .ok("pulls/5/reviews", &self.reviews())
            .ok("issues/5/comments", &self.comments());
        let gh = gh.ok("graphql", &self.ledger());
        gh.ok("check-runs", &self.check_runs())
            .ok("check-runs", &self.check_runs())
            .ok("check-suites", EMPTY_SUITES)
            .ok("/status", r#"{"total_count":0,"statuses":[]}"#)
            .ok("rules/branches", rules)
            .ok("pulls/5", &included(FAKE_DATE, &self.pull()))
            .ok("graphql", &self.graph())
    }

    /// Two reads of the pull request, one for the gate and one for the fence right before the
    /// merge. Both answer as this scene does.
    pub(super) fn gh(&self) -> FakeGh {
        self.then(self)
    }

    /// Two reads whose branch rules are `rules`.
    pub(super) fn gh_with_rules(&self, rules: &str) -> FakeGh {
        self.reads(self.reads(FakeGh::new(), rules), rules)
    }

    /// The gate reads this scene, the fence reads `later`: what changed in between.
    pub(super) fn then(&self, later: &Self) -> FakeGh {
        later.reads(self.reads(FakeGh::new(), RULES), RULES)
    }
}
