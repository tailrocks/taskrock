//! Fork pull requests, a foreign `origin` and merge commits are refused before any change,
//! and the Git calls cannot be bent by `rebase.updateRefs` or `color.ui`.

use std::cell::RefCell;

use crate::gh::FakeGh;

use super::support::{Script, gh, is_command, link, ok, root};

fn bare(replies: Vec<(&str, super::Output)>) -> Script {
    let mut all = vec![
        ("config --local --show-origin --null --list", ok("")),
        ("status --porcelain", ok("")),
        ("branch --show-current", ok("feat/child")),
        ("rev-parse HEAD", ok("oldhead")),
        ("rev-parse --show-toplevel", ok(&format!("{}\n", root()))),
        ("ls-files -v -z", ok("")),
        (
            "log -z --name-only --format= --no-renames parent..oldhead",
            ok(""),
        ),
        ("remote get-url origin", ok("https://github.com/o/r")),
        (
            "remote get-url --push --all origin",
            ok("https://github.com/o/r"),
        ),
    ];
    for (pattern, output) in replies {
        if let Some((_, existing)) = all.iter_mut().find(|(key, _)| *key == pattern) {
            *existing = output;
        } else {
            all.push((pattern, output));
        }
    }
    Script {
        replies: RefCell::new(all.into_iter().map(|(p, o)| (p.to_owned(), o)).collect()),
        calls: RefCell::new(Vec::new()),
        invocations: RefCell::new(Vec::new()),
    }
}

fn mutated(git: &Script) -> bool {
    let calls = git.calls.borrow();
    calls.iter().any(|call| {
        ["fetch", "rebase", "push", "reset"]
            .iter()
            .any(|verb| is_command(call, verb))
    })
}

#[test]
fn command_detection_skips_leading_git_config_options() {
    for call in [
        "rebase --onto target base",
        "-c core.hooksPath=/dev/null -c submodule.recurse=false -c merge.directoryRenames=false rebase --onto target base",
    ] {
        assert!(is_command(call, "rebase"), "{call}");
    }
    assert!(!is_command(
        "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead",
        "rebase"
    ));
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
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("foreign origin");
    assert!(error.to_string().contains("origin and"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn same_repository_path_on_foreign_host_refuses_before_fetch() {
    let git = bare(vec![(
        "remote get-url origin",
        ok("https://evil.example/o/r"),
    )]);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("foreign host");
    assert!(error.to_string().contains("origin and"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn foreign_push_url_refuses_before_fetch() {
    let git = bare(vec![
        ("remote get-url origin", ok("git@github.com:o/r.git")),
        (
            "remote get-url --push --all origin",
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
        ("remote get-url origin", ok("git@github.com:o/r.git")),
        (
            "remote get-url --push --all origin",
            ok("git@github.com:o/r.git\ngit@evil.example:o/r.git"),
        ),
    ]);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git)
        .expect_err("foreign second push URL");
    assert!(error.to_string().contains("every push URL"), "{error}");
    assert!(!mutated(&git));
}

#[test]
fn ignored_path_changed_by_target_refuses_before_rebase() {
    let git = super::support::Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    replies
        .iter_mut()
        .find(|(call, _)| call.starts_with("ls-files -z --others"))
        .expect("ignored reply")
        .1
        .text = "cache/é/\0".into();
    replies
        .iter_mut()
        .find(|(call, _)| {
            call == "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main"
        })
        .expect("diff reply")
        .1
        .text = "cache/é/item\0".into();
    drop(replies);
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("ignored collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| call
        == "-c core.hooksPath=/dev/null fetch origin +refs/heads/main:refs/remotes/origin/main"));
    assert!(!calls.iter().any(|call| is_command(call, "rebase")));
    assert!(!calls.iter().any(|call| is_command(call, "reset")));
}

#[test]
fn ignored_file_prefix_of_changed_path_refuses_before_rebase() {
    let git = super::support::Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    replies
        .iter_mut()
        .find(|(call, _)| call.starts_with("ls-files -z --others"))
        .expect("ignored reply")
        .1
        .text = "cache\0".into();
    replies
        .iter_mut()
        .find(|(call, _)| {
            call == "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main"
        })
        .expect("diff reply")
        .1
        .text = "cache/item\0".into();
    drop(replies);
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "rebase"))
    );
}

#[test]
fn ignored_intermediate_commit_path_refuses_before_rebase() {
    let git = super::support::Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    replies
        .iter_mut()
        .find(|(call, _)| call.starts_with("ls-files -z --others"))
        .expect("ignored reply")
        .1
        .text = "transient\0".into();
    replies
        .iter_mut()
        .find(|(call, _)| call == "log --ignore-submodules=none -z --name-only")
        .expect("log reply")
        .1
        .text = "transient\0".into();
    drop(replies);
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "rebase"))
    );
}

#[test]
fn filter_free_patch_mismatch_restores_without_push() {
    let git = super::support::Script::new("1: a = 1: b same", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .filter(|(call, _)| call == "-c core.quotePath=true diff-tree --no-commit-id -r")
        .nth(1)
        .expect("rebased patch")
        .1
        .text = "different patch".into();
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("patch mismatch");
    assert!(error.to_string().contains("branch restored"), "{error}");
    let calls = git.calls.borrow();
    assert!(
        calls.iter().any(|call| call
            == "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead")
    );
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}

#[test]
fn branch_or_head_mismatch_refuses_before_mutation() {
    for (pattern, text) in [
        ("branch --show-current", "feat/other"),
        ("rev-parse HEAD", "wronghead"),
    ] {
        let git = bare(vec![(pattern, ok(text))]);
        let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("mismatch");
        assert!(error.to_string().contains("checked out branch"), "{error}");
        assert!(!mutated(&git));
    }
}

#[test]
fn merge_commit_in_range_refuses_before_rebase() {
    let git = bare(vec![
        ("remote get-url origin", ok("git@github.com:o/r.git")),
        (
            "remote get-url --push --all origin",
            ok("git@github.com:o/r.git"),
        ),
        ("rev-list --merges", ok("mergecommit")),
    ]);
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(!mutated(&git));
}

#[test]
fn rebase_and_range_diff_ignore_user_ref_and_color_settings() {
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some("parent"), &git).expect("restack");
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| {
        call.starts_with("-c core.hooksPath=/dev/null -c submodule.recurse=false -c merge.directoryRenames=false rebase --no-update-refs --onto ")
    }));
    assert!(
        calls
            .iter()
            .any(|call| call.starts_with("range-diff --no-color "))
    );
}

fn set(git: &Script, prefix: &str, text: &str) {
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call.starts_with(prefix))
        .expect("scripted reply")
        .1
        .text = text.into();
}

#[test]
fn ignored_directory_collides_with_a_changed_file_of_its_name() {
    let git = Script::new("1: a = 1: b same", true);
    set(&git, "ls-files -z --others", "cache/\0");
    set(
        &git,
        "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main",
        "cache\0",
    );
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("ignored collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "rebase"))
    );
}
#[test]
fn a_changed_blob_fails_verification_and_rollback_checks_only_the_endpoints() {
    let git = Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    let second = replies
        .iter_mut()
        .filter(|(call, _)| call == "-c core.quotePath=true diff-tree --no-commit-id -r")
        .nth(1)
        .expect("second raw diff");
    second.1.text = ":100644 100644 aaa ccc M\ta\n".into();
    drop(replies);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("changed blob");
    assert!(error.to_string().contains("branch restored"), "{error}");
    let calls = git.calls.borrow();
    let rebase = calls
        .iter()
        .position(|call| is_command(call, "rebase"))
        .expect("rebase");
    assert!(!calls[rebase..].iter().any(|call| is_command(call, "log")));
    assert!(
        calls.iter().any(|call| call
            == "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead")
    );
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}

#[test]
fn distinct_non_utf8_paths_stay_distinct_in_patch_verification() {
    let git = Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    let mut raw = replies
        .iter_mut()
        .filter(|(call, _)| call == "-c core.quotePath=true diff-tree --no-commit-id -r");
    raw.next().expect("old").1.text = ":100644 100644 aaa bbb M\t\"\\377\"\n".into();
    raw.next().expect("new").1.text = ":100644 100644 aaa bbb M\t\"\\376\"\n".into();
    drop(replies);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("paths differ");
    assert!(
        error.to_string().contains("commit patches changed"),
        "{error}"
    );
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "push"))
    );
}
