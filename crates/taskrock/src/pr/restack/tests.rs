use self::support::{Script, gh, is_command, link};
use super::Output;
mod directory_renames;
mod guards;
mod hooks;
mod merge_type_change;
mod nested_submodules;
mod push_flags;
mod raw_modes;
mod real_git;
mod real_git_paths;
mod refs;
mod review;
mod state;
mod support;
mod symlink_ranges;
mod transient_submodule;
mod windows_components;
mod worktree_guards;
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

    let error =
        super::run(&gh(), &link(), Some("parent"), &git).expect_err("post-rebase HEAD failure");
    assert!(error.to_string().contains("git rev-parse HEAD failed"));
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| {
        call == "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead"
    }));
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}
#[test]
fn differing_pair_restores_without_push() {
    let git = Script::new("1: a ! 1: b changed", true);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    let calls = git.calls.borrow();
    assert!(
        calls.iter().any(|call| call
            == "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead")
    );
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}
#[test]
fn conflict_aborts_and_does_not_push() {
    let git = Script::new("", false);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    let calls = git.calls.borrow();
    assert!(calls.iter().any(
        |call| call == "-c core.hooksPath=/dev/null -c submodule.recurse=false rebase --abort"
    ));
    assert!(!calls.iter().any(|call| is_command(call, "reset")));
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}

#[test]
fn subject_containing_pair_marker_does_not_accept_changed_pair() {
    let git = Script::new("1: a ! 1: b subject = has equals", true);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "push"))
    );
}
#[test]
fn unmatched_range_pair_restores_and_never_pushes() {
    let git = Script::new("1: a < -: -------", true);
    let error = super::run(&gh(), &link(), Some("parent"), &git).expect_err("unmatched pair");
    assert!(error.to_string().contains("branch restored"), "{error}");
    let calls = git.calls.borrow();
    assert!(
        calls.iter().any(|call| call
            == "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead")
    );
    assert!(!calls.iter().any(|call| is_command(call, "push")));
}
#[test]
fn failed_abort_reports_mid_rebase() {
    let git = Script::new("", false);
    let mut replies = git.replies.borrow_mut();
    let abort = replies
        .iter_mut()
        .find(|(call, _)| {
            call == "-c core.hooksPath=/dev/null -c submodule.recurse=false rebase --abort"
        })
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
            .any(|call| is_command(call, "reset"))
    );
}
#[test]
fn rollback_keeps_an_ignored_file_on_a_changed_path() {
    let git = Script::new("1: a ! 1: b changed", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call == "diff --ignore-submodules=none -z --name-only HEAD oldhead")
        .expect("diff")
        .1
        .text = "target/out.txt".into();
    let error = super::run(&gh(), &link(), Some("parent"), &git).expect_err("changed range");
    assert!(error.to_string().contains("NOT restored"), "{error}");
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "reset"))
    );
}
