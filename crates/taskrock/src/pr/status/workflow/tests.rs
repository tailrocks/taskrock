use crate::gh::{FAKE_DATE, FakeGh, included};
use crate::link::PullLink;
use crate::pr::snapshot::case_tests::{EMPTY_SUITES, ledger_for};
use crate::pr::status::{self, evaluate::State};
use serde_json::{Value, json};

const HEAD: &str = "0123456789abcdef0123456789abcdef01234567";
const OTHER: &str = "fedcba9876543210fedcba9876543210fedcba98";
fn link() -> PullLink {
    PullLink {
        owner: "tailrocks".into(),
        repo: "taskrock".into(),
        number: 5,
    }
}
fn check(id: u64, suite: u64, slug: &str, conclusion: &str) -> Value {
    json!({"id":id,"name":"Required","status":"completed","conclusion":conclusion,"app":{"slug":slug},"check_suite":{"id":suite}})
}
fn run(id: u64, suite: u64, event: &str, status: &str) -> Value {
    json!({"id":id,"workflow_id":5,"check_suite_id":suite,"head_sha":HEAD,"head_branch":"feature","head_repository":{"full_name":"tailrocks/taskrock"},"event":event,"status":status,"created_at":format!("2026-11-28T20:{id:02}:00Z")})
}
fn fake(
    checks: Vec<Value>,
    rules: bool,
    status: &str,
    workflow: Result<Value, &str>,
    draft: bool,
) -> FakeGh {
    let rule = if rules {
        json!([[{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"Required"}]}}]])
    } else {
        json!([[]])
    };
    fake_rules(checks, Ok(rule), status, workflow, draft)
}
fn fake_rules(
    checks: Vec<Value>,
    rule: Result<Value, &str>,
    status: &str,
    workflow: Result<Value, &str>,
    draft: bool,
) -> FakeGh {
    let body = json!({"total_count":checks.len(),"check_runs":checks}).to_string();
    drop(checks);
    fake_pages(&[body.clone(), body], rule, status, workflow, draft)
}
/// As `fake_rules`, with the bodies that the check-run requests get in turn: the pages of the
/// first read, then the pages of the second.
fn fake_pages(
    pages: &[String],
    rule: Result<Value, &str>,
    status: &str,
    workflow: Result<Value, &str>,
    draft: bool,
) -> FakeGh {
    let repo = json!({"full_name":"tailrocks/taskrock","default_branch":"main"});
    let pull = json!({"number":5,"node_id":"PR_5","state":"open","merged":false,"draft":draft,"body":"Closes #5","mergeable":true,"mergeable_state":"clean","base":{"ref":"main","repo":repo},"head":{"ref":"feature","sha":HEAD,"repo":repo}});
    let reviews = json!([[{"body":format!("Reviewer: reviewer\nVERDICT: PASS head={HEAD}"),"submitted_at":"2026-11-28T10:00:00Z","user":{"login":"reviewer"}}]]);
    let graph = json!({"data":{"repository":{"mergeQueue":null,"pullRequest":{"mergeQueueEntry":null,"reviewThreads":{"pageInfo":{"hasNextPage":false,"endCursor":null},"nodes":[]}}}}});
    let gh = FakeGh::new()
        .fail("taskrock.toml", "gh: Not Found (HTTP 404)")
        .ok("pulls/5/reviews", &reviews.to_string())
        .ok("issues/5/comments", "[[]]")
        .ok("check-suites", EMPTY_SUITES)
        .ok("/status", status)
        .ok("pulls/5", &included(FAKE_DATE, &pull.to_string()))
        .ok("graphql", &ledger_for(&[]))
        .ok("graphql", &graph.to_string());
    let gh = pages.iter().fold(gh, |gh, body| {
        gh.ok(&format!("commits/{HEAD}/check-runs?"), body)
    });
    let gh = match rule {
        Ok(rule) => gh.ok("rules/branches", &rule.to_string()),
        Err(error) => gh.fail("rules/branches", error),
    };
    match workflow {
        Ok(body) => gh.ok(
            &format!("actions/runs?head_sha={HEAD}&per_page=100"),
            &body.to_string(),
        ),
        Err(error) => gh.fail(&format!("actions/runs?head_sha={HEAD}&per_page=100"), error),
    }
}
fn workflows(runs: Vec<Value>) -> Value {
    let result = json!({"total_count":runs.len(),"workflow_runs":runs});
    drop(runs);
    result
}
fn empty_status() -> &'static str {
    r#"{"total_count":0,"statuses":[]}"#
}
fn scene(runs: Vec<Value>) -> FakeGh {
    fake(
        vec![check(10, 100, "github-actions", "success")],
        true,
        empty_status(),
        Ok(workflows(runs)),
        false,
    )
}
fn state(gh: &dyn crate::gh::Gh) -> State {
    status::verdict(gh, &link()).expect("verdict").1.state
}
fn codes(gh: &FakeGh) -> Vec<String> {
    status::verdict(gh, &link())
        .expect("verdict")
        .1
        .findings
        .into_iter()
        .map(|f| f.code.as_str().into())
        .collect()
}

mod boundary;
mod cases;
mod pages;
mod pinned;
mod responses;
