//! Fork pull requests, a foreign `origin` and merge commits are refused before any change,
//! and the Git calls cannot be bent by `rebase.updateRefs` or `color.ui`.

use std::cell::RefCell;

use crate::gh::FakeGh;

use super::{Script, gh, link, ok};

fn bare(replies: Vec<(&str, super::Output)>) -> Script {
    let mut all = vec![
        ("status --porcelain", ok("")),
        ("branch --show-current", ok("feat/child")),
        ("rev-parse HEAD", ok("oldhead")),
    ];
    all.extend(replies);
    Script {
        replies: RefCell::new(all.into_iter().map(|(p, o)| (p.to_owned(), o)).collect()),
        calls: RefCell::new(Vec::new()),
    }
}

fn mutated(git: &Script) -> bool {
    let calls = git.calls.borrow();
    calls.iter().any(|call| {
        ["fetch ", "rebase ", "push ", "reset "]
            .iter()
            .any(|verb| call.starts_with(verb))
    })
}

#[test]
fn fork_pull_request_refuses_before_git() {
    let gh = FakeGh::new().ok(
        "pulls/5",
        include_str!("../../../../fixtures/pull-restack-fork.json"),
    );
    let git = bare(Vec::new());
    assert!(super::super::run(&gh, &link(), Some("parent"), &git).is_err());
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn foreign_origin_refuses_before_fetch() {
    let git = bare(vec![(
        "remote get-url origin",
        ok("git@github.com:fork/r.git"),
    )]);
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(!mutated(&git));
}

#[test]
fn merge_commit_in_range_refuses_before_rebase() {
    let git = bare(vec![
        ("remote get-url origin", ok("git@github.com:o/r.git")),
        ("rev-list --merges", ok("mergecommit")),
    ]);
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(!mutated(&git));
}

#[test]
fn rebase_and_range_diff_ignore_user_ref_and_color_settings() {
    let git = super::Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some("parent"), &git).expect("restack");
    let calls = git.calls.borrow();
    assert!(
        calls
            .iter()
            .any(|call| call.starts_with("rebase --no-update-refs --onto "))
    );
    assert!(
        calls
            .iter()
            .any(|call| call.starts_with("range-diff --no-color "))
    );
}
