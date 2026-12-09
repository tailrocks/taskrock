//! Fork pull requests, a foreign `origin` and merge commits are refused before any change, and
//! a rebase that changed a patch pushes nothing.

use crate::gh::FakeGh;

use super::support::{Script, gh, is_command, link, ok};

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

fn mutated(git: &Script) -> bool {
    let calls = git.calls.borrow();
    calls.iter().any(|call| {
        ["fetch", "checkout", "rebase", "push"]
            .iter()
            .any(|verb| is_command(call, verb))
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
        "operator: remote get-url origin",
        ok("git@github.com:fork/r.git"),
    )]);
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("foreign origin");
    assert!(error.to_string().contains("origin and"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn same_repository_path_on_foreign_host_refuses_before_fetch() {
    let git = bare(vec![(
        "operator: remote get-url origin",
        ok("https://evil.example/o/r"),
    )]);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("foreign host");
    assert!(error.to_string().contains("origin and"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn foreign_push_url_refuses_before_fetch() {
    let git = bare(vec![
        (
            "operator: remote get-url origin",
            ok("git@github.com:o/r.git"),
        ),
        (
            "operator: remote get-url --push --all origin",
            ok("git@evil.example:o/r.git"),
        ),
    ]);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("foreign push");
    assert!(error.to_string().contains("origin and"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn foreign_second_push_url_refuses_before_fetch() {
    let git = bare(vec![
        (
            "operator: remote get-url origin",
            ok("git@github.com:o/r.git"),
        ),
        (
            "operator: remote get-url --push --all origin",
            ok("git@github.com:o/r.git\ngit@evil.example:o/r.git"),
        ),
    ]);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git)
        .expect_err("foreign second push URL");
    assert!(error.to_string().contains("every push URL"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn merge_commit_in_range_refuses_before_rebase() {
    let git = bare(vec![("private: rev-list --merges", ok("mergecommit"))]);
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(!git.ran("rebase") && !git.ran("push"));
}

#[test]
fn moved_head_refuses_before_rebase() {
    let git = bare(Vec::new());
    git.set("private: rev-parse --verify", 0, "otherhead\n");
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("moved");
    assert!(error.to_string().contains("head moved"), "{error}");
    assert!(!git.ran("rebase") && !git.ran("push"));
}

#[test]
fn rebase_and_range_diff_ignore_user_ref_color_and_textconv_settings() {
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some("parent"), &git).expect("restack");
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| {
        call.starts_with("private: -c merge.directoryRenames=false rebase --no-update-refs --onto ")
    }));
    assert!(
        calls
            .iter()
            .any(|call| call.starts_with("private: range-diff --no-color --no-textconv "))
    );
}

#[test]
fn filter_free_patch_mismatch_pushes_nothing() {
    let git = Script::new("1: a = 1: b same", true);
    git.set(
        "private: -c core.quotePath=true diff-tree",
        1,
        "different patch",
    );
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("patch mismatch");
    assert!(error.to_string().contains("nothing was pushed"), "{error}");
    assert!(!git.ran("push"));
}

#[test]
fn a_changed_blob_fails_verification() {
    let git = Script::new("1: a = 1: b same", true);
    git.set(
        "private: -c core.quotePath=true diff-tree",
        1,
        ":100644 100644 aaa ccc M\ta\n",
    );
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("changed blob");
    assert!(
        error.to_string().contains("commit patches changed"),
        "{error}"
    );
    assert!(!git.ran("push"));
}

#[test]
fn distinct_non_utf8_paths_stay_distinct_in_patch_verification() {
    let git = Script::new("1: a = 1: b same", true);
    let prefix = "private: -c core.quotePath=true diff-tree";
    git.set(prefix, 0, ":100644 100644 aaa bbb M\t\"\\377\"\n");
    git.set(prefix, 1, ":100644 100644 aaa bbb M\t\"\\376\"\n");
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("paths differ");
    assert!(
        error.to_string().contains("commit patches changed"),
        "{error}"
    );
    assert!(!git.ran("push"));
}
