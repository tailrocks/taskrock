use self::support::{Script, gh, link, ok};
use super::Output;
use std::cell::RefCell;
mod guards;
mod real_git;
mod real_git_paths;
mod refs;
mod state;
mod support;
mod windows_components;
#[test]
fn equal_pairs_push_with_lease() {
    let git = Script::new("1: a = 1: b same", true);
    assert_eq!(
        super::run(&gh(), &link(), Some("parent"), &git).expect("restack"),
        0
    );
    let calls = git.calls.borrow();
    let fetch = calls
        .iter()
        .position(|call| call == "fetch origin +refs/heads/main:refs/remotes/origin/main")
        .expect("fetch");
    let rebase = calls
        .iter()
        .position(|call| call.starts_with("rebase --no-update-refs --onto"))
        .expect("rebase");
    assert!(fetch < rebase);
    assert!(calls.iter().any(|call| call == "push --force-with-lease=refs/heads/feat/child:oldhead origin HEAD:refs/heads/feat/child"));
}

#[test]
fn differing_pair_restores_without_push() {
    let git = Script::new("1: a ! 1: b changed", true);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| call == "reset --hard oldhead"));
    assert!(!calls.iter().any(|call| call.starts_with("push ")));
}
#[test]
fn conflict_aborts_and_does_not_push() {
    let git = Script::new("", false);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| call == "rebase --abort"));
    assert!(!calls.iter().any(|call| call == "reset --hard oldhead"));
    assert!(!calls.iter().any(|call| call.starts_with("push ")));
}

#[test]
fn dirty_tree_refuses_before_git_mutation() {
    let git = Script {
        replies: RefCell::new(vec![("status --porcelain".into(), ok(" M file"))]),
        calls: RefCell::new(Vec::new()),
        invocations: RefCell::new(Vec::new()),
    };
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert_eq!(git.calls.borrow().as_slice(), ["status --porcelain"]);
}

#[test]
fn missing_onto_from_refuses_before_git_mutation() {
    let git = Script {
        replies: RefCell::new(Vec::new()),
        calls: RefCell::new(Vec::new()),
        invocations: RefCell::new(Vec::new()),
    };
    assert!(super::run(&gh(), &link(), None, &git).is_err());
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn subject_containing_pair_marker_does_not_accept_changed_pair() {
    let git = Script::new("1: a ! 1: b subject = has equals", true);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| call.starts_with("push "))
    );
}

#[test]
fn unmatched_range_pair_restores_and_never_pushes() {
    let git = Script::new("1: a < -: -------", true);
    let error = super::run(&gh(), &link(), Some("parent"), &git).expect_err("unmatched pair");
    assert!(error.to_string().contains("branch restored"), "{error}");
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| call == "reset --hard oldhead"));
    assert!(!calls.iter().any(|call| call.starts_with("push ")));
}

#[test]
fn failed_abort_reports_mid_rebase() {
    let git = Script::new("", false);
    let mut replies = git.replies.borrow_mut();
    let abort = replies
        .iter_mut()
        .find(|(call, _)| call == "rebase --abort")
        .expect("abort reply");
    abort.1.success = false;
    drop(replies);
    let error = super::run(&gh(), &link(), Some("parent"), &git).expect_err("rebase failure");
    assert!(error.to_string().contains("abort failed"), "{error}");
    assert!(error.to_string().contains("inspect git status"), "{error}");
}

#[test]
fn dirty_tree_after_verification_failure_is_not_reset() {
    let git = Script::new("1: a ! 1: b changed", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .filter(|(call, _)| call == "status --porcelain")
        .nth(1)
        .expect("status")
        .1
        .text = " M file".into();
    let error = super::run(&gh(), &link(), Some("parent"), &git).expect_err("changed range");
    assert!(
        error.to_string().contains("NOT restored to oldhead"),
        "{error}"
    );
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| call.starts_with("reset "))
    );
}

#[test]
fn rollback_keeps_an_ignored_file_on_a_changed_path() {
    let git = Script::new("1: a ! 1: b changed", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call == "diff -z --name-only HEAD oldhead")
        .expect("diff")
        .1
        .text = "target/out.txt".into();
    let error = super::run(&gh(), &link(), Some("parent"), &git).expect_err("changed range");
    assert!(error.to_string().contains("NOT restored"), "{error}");
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| call.starts_with("reset "))
    );
}
