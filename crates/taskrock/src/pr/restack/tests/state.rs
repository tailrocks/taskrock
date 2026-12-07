//! A pull request that is not open is refused before any Git command.

use std::cell::RefCell;

use crate::gh::FakeGh;

use super::support::{Script, link};

fn refused(fixture: &str) {
    let gh = FakeGh::new().ok("pulls/5", fixture);
    let git = Script {
        replies: RefCell::new(Vec::new()),
        calls: RefCell::new(Vec::new()),
        invocations: RefCell::new(Vec::new()),
    };
    let error = super::super::run(&gh, &link(), Some("parent"), &git).expect_err("refused");
    assert!(error.to_string().contains("must be open"), "{error}");
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn closed_pull_request_refuses_before_git() {
    refused(include_str!(
        "../../../../fixtures/pull-restack-closed.json"
    ));
}

#[test]
fn merged_pull_request_refuses_before_git() {
    refused(include_str!(
        "../../../../fixtures/pull-restack-merged.json"
    ));
}
