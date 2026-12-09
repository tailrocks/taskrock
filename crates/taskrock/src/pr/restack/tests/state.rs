//! A pull request that is not open is refused before any Git command.

use std::cell::RefCell;

use crate::gh::FakeGh;

use super::support::{Script, gh, is_command, link, ok};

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
    let invocations = git.invocations.borrow();
    for invocation in invocations.iter() {
        assert!(
            invocation.starts_with("-c core.hooksPath=/dev/null -c core.fsmonitor=false "),
            "{invocation}"
        );
        assert_eq!(
            invocation.matches("core.hooksPath=/dev/null").count(),
            1,
            "{invocation}"
        );
        assert_eq!(
            invocation.matches("core.fsmonitor=false").count(),
            1,
            "{invocation}"
        );
    }
}

#[test]
fn conflict_side_ignored_destination_refuses_before_rebase() {
    conflict_side_ignored_destination_refuses("dir~1234567 (subject)/\0");
}

#[test]
fn conflict_side_ignored_file_inside_destination_refuses_before_rebase() {
    conflict_side_ignored_destination_refuses("dir~1234567 (subject)/nested/file\0");
}

fn conflict_side_ignored_destination_refuses(ignored: &str) {
    let git = Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    replies
        .iter_mut()
        .find(|(call, _)| call == "ls-files -z --others")
        .expect("ignored listing")
        .1
        .text = ignored.into();
    replies
        .iter_mut()
        .find(|(call, _)| {
            call == "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main"
        })
        .expect("changed paths")
        .1
        .text = "dir\0dir/file\0".into();
    drop(replies);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| { is_command(call, "rebase") || is_command(call, "push") })
    );
}

#[test]
fn unrelated_ignored_prefix_does_not_refuse() {
    let git = Script::new("1: a = 1: b same", true);
    let mut replies = git.replies.borrow_mut();
    replies
        .iter_mut()
        .find(|(call, _)| call == "ls-files -z --others")
        .expect("ignored listing")
        .1
        .text = "dir-old\0".into();
    replies
        .iter_mut()
        .find(|(call, _)| {
            call == "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main"
        })
        .expect("changed paths")
        .1
        .text = "dir\0dir/file\0".into();
    drop(replies);
    super::super::run(&gh(), &link(), Some("parent"), &git).expect("unrelated ignored path");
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
        replies: RefCell::new(vec![
            ("config --show-origin --null --list".into(), ok("")),
            ("status --porcelain".into(), ok(" M file")),
        ]),
        calls: RefCell::new(Vec::new()),
        invocations: RefCell::new(Vec::new()),
    };
    assert!(super::super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(git.calls.borrow()[1].starts_with("status --porcelain"));
}

#[test]
fn post_rebase_head_failure_restores_before_push() {
    let git = Script::new("1: a = 1: b same", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .filter(|(call, _)| call == "rev-parse HEAD")
        .nth(1)
        .expect("post-rebase HEAD reply")
        .1
        .success = false;

    let error = super::super::run(&gh(), &link(), Some("parent"), &git)
        .expect_err("post-rebase HEAD failure");
    assert!(error.to_string().contains("git rev-parse HEAD failed"));
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| {
        call == "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead"
    }));
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}
