//! A pull request that is not open is refused before any Git command.

use std::cell::RefCell;

use crate::gh::FakeGh;

use super::support::{Script, gh, link, ok};

#[test]
fn equal_pairs_push_with_lease() {
    let git = Script::new("1: a = 1: b same", true);
    assert_eq!(
        super::super::run(&gh(), &link(), Some("parent"), &git).expect("restack"),
        0
    );
    let calls = git.calls.borrow();
    let fetch = calls
        .iter()
        .position(|call| call == "-c core.hooksPath=/dev/null fetch origin +refs/heads/main:refs/remotes/origin/main")
        .expect("fetch");
    let rebase = calls
        .iter()
        .position(|call| {
            call.starts_with("-c core.hooksPath=/dev/null -c submodule.recurse=false -c merge.directoryRenames=false rebase --no-update-refs --onto")
        })
        .expect("rebase");
    assert!(fetch < rebase);
    assert!(calls.iter().any(|call| call == "-c core.hooksPath=/dev/null push --no-follow-tags --recurse-submodules=no --force-with-lease=refs/heads/feat/child:oldhead origin HEAD:refs/heads/feat/child"));
}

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

#[test]
fn dirty_tree_refuses_before_git_mutation() {
    let git = Script {
        replies: RefCell::new(vec![("status --porcelain".into(), ok(" M file"))]),
        calls: RefCell::new(Vec::new()),
        invocations: RefCell::new(Vec::new()),
    };
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(git.calls.borrow()[0].starts_with("status --porcelain"));
}
