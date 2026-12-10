//! Fork pull requests and merge commits are refused before any change, and
//! a rebase that changed a patch pushes nothing.

use crate::gh::FakeGh;

use super::support::{PARENT, Script, gh, link, ok};

/// The queries before the fetch, with `replies` overriding or adding patterns.
fn bare(replies: Vec<(&str, super::Output)>) -> Script {
    let git = Script::new("1: a = 1: b same", true);
    for (pattern, output) in replies {
        let mut all = git.replies.borrow_mut();
        match all.iter_mut().find(|(key, _)| key == pattern) {
            Some((_, existing)) => *existing = output,
            None => all.push((pattern.to_owned(), output)),
        }
    }
    git
}

#[test]
fn fork_pull_request_refuses_before_git() {
    let gh = FakeGh::new().ok(
        "pulls/5",
        include_str!("../../../../fixtures/pull-restack-fork.json"),
    );
    let git = bare(Vec::new());
    assert!(super::super::run(&gh, &link(), Some(PARENT), &git).is_err());
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn a_pull_request_into_another_branch_refuses_before_git() {
    let pull = include_str!("../../../../fixtures/pull-restack-open.json")
        .replace(r#""base":{"ref":"main""#, r#""base":{"ref":"feat/parent""#);
    let gh = FakeGh::new()
        .ok("pulls/5", &pull)
        .ok("auth token", "gho_fixture\n");
    let git = bare(Vec::new());
    let error = super::super::run(&gh, &link(), Some(PARENT), &git).expect_err("stacked");
    assert!(
        error.to_string().contains("must target the default branch"),
        "{error}"
    );
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn merge_commit_in_range_refuses_before_rebase() {
    let git = bare(vec![("private: rev-list --merges", ok("mergecommit"))]);
    assert!(super::super::run(&gh(), &link(), Some(PARENT), &git).is_err());
    assert!(!git.ran("rebase") && !git.ran("push"));
}

#[test]
fn moved_head_refuses_before_rebase() {
    let git = bare(Vec::new());
    git.set(
        "private: rev-parse --verify",
        0,
        "3333333333333333333333333333333333333333\n",
    );
    let error = super::super::run(&gh(), &link(), Some(PARENT), &git).expect_err("moved");
    assert!(error.to_string().contains("head moved"), "{error}");
    assert!(!git.ran("rebase") && !git.ran("push"));
}

#[test]
fn rebase_and_range_diff_ignore_user_ref_color_and_textconv_settings() {
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some(PARENT), &git).expect("restack");
    let calls = git.calls.borrow();
    assert!(
        calls
            .iter()
            .any(|call| { call.starts_with("private: rebase --no-update-refs --onto ") })
    );
    assert!(
        calls
            .iter()
            .any(|call| call.starts_with("private: range-diff --no-color --no-textconv "))
    );
}

#[test]
fn filter_free_patch_mismatch_pushes_nothing() {
    let git = Script::new("1: a = 1: b same", true);
    git.set("private: diff-tree", 1, "different patch");
    let error = super::super::run(&gh(), &link(), Some(PARENT), &git).expect_err("patch mismatch");
    assert!(error.to_string().contains("nothing was pushed"), "{error}");
    assert!(!git.ran("push"));
}

#[test]
fn a_changed_blob_fails_verification() {
    let git = Script::new("1: a = 1: b same", true);
    git.set("private: diff-tree", 1, ":100644 100644 aaa ccc M\ta\n");
    let error = super::super::run(&gh(), &link(), Some(PARENT), &git).expect_err("changed blob");
    assert!(
        error.to_string().contains("commit patches changed"),
        "{error}"
    );
    assert!(!git.ran("push"));
}

#[test]
fn distinct_non_utf8_paths_stay_distinct_in_patch_verification() {
    let git = Script::new("1: a = 1: b same", true);
    let prefix = "private: diff-tree";
    git.set(prefix, 0, ":100644 100644 aaa bbb M\t\"\\377\"\n");
    git.set(prefix, 1, ":100644 100644 aaa bbb M\t\"\\376\"\n");
    let error = super::super::run(&gh(), &link(), Some(PARENT), &git).expect_err("paths differ");
    assert!(
        error.to_string().contains("commit patches changed"),
        "{error}"
    );
    assert!(!git.ran("push"));
}
