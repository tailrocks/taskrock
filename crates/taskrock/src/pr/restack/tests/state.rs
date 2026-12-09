//! The order of the Git calls, the states that are refused before any of them, and the
//! minimum Git version.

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
    let position = |want: &str| {
        calls
            .iter()
            .position(|call| call.starts_with(want))
            .unwrap_or_else(|| panic!("{want} in {calls:#?}"))
    };
    let fetch = position(
        "network: fetch --no-tags --no-write-fetch-head --recurse-submodules=no https://github.com/o/r \
         +refs/heads/main:refs/remotes/origin/main +refs/heads/feat/child:refs/remotes/origin/feat/child",
    );
    let checkout = position("private: checkout -q --detach oldhead");
    let rebase = position(
        "private: -c merge.directoryRenames=false rebase --no-update-refs --onto refs/remotes/origin/main parent",
    );
    let push = position(
        "network: push --no-follow-tags --recurse-submodules=no \
         --force-with-lease=refs/heads/feat/child:oldhead https://github.com/o/r newhead:refs/heads/feat/child",
    );
    assert!(fetch < checkout && checkout < rebase && rebase < push);
}

fn refused(fixture: &str) {
    let gh = FakeGh::new().ok("pulls/5", fixture);
    let git = Script::with(Vec::new());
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
fn post_rebase_head_failure_pushes_nothing() {
    let git = Script::new("1: a = 1: b same", true);
    git.fail("private: rev-parse HEAD", 0);
    let error = super::super::run(&gh(), &link(), Some("parent"), &git)
        .expect_err("post-rebase HEAD failure");
    assert!(
        error.to_string().contains("git rev-parse HEAD failed"),
        "{error}"
    );
    assert!(!git.ran("push"));
}

// Test review A17 (D4): Git older than 2.40 has no `GIT_ATTR_SOURCE`.

#[test]
fn old_git_is_refused() {
    for (version, accepted) in [
        ("git version 2.39.5 (Apple Git-154)\n", false),
        ("git version 2.9.5\n", false),
        ("not a version\n", false),
        ("git version 2.40.0\n", true),
        ("git version 2.100.0\n", true),
    ] {
        let git = Script::new("1: a = 1: b same", true);
        git.set("operator: version", 0, version);
        let result = super::super::run(&gh(), &link(), Some("parent"), &git);
        assert_eq!(result.is_ok(), accepted, "{version}: {result:?}");
        if !accepted {
            let error = result.expect_err("refused").to_string();
            assert!(error.contains("GIT_ATTR_SOURCE"), "{error}");
            let calls = git.calls.borrow();
            assert!(
                calls
                    .iter()
                    .all(|call| call.starts_with("operator: version")),
                "{calls:?}"
            );
        }
    }
}

// D3: a rerun after the push finds the head already on the default branch.

#[test]
fn head_already_on_the_default_branch_is_a_no_op() {
    let git = Script::new("1: a = 1: b same", true);
    git.replies
        .borrow_mut()
        .retain(|(call, _)| !call.starts_with("private: merge-base"));
    git.replies
        .borrow_mut()
        .push(("private: merge-base --is-ancestor".into(), ok("")));
    assert_eq!(
        super::super::run(&gh(), &link(), Some("parent"), &git).expect("no-op"),
        0
    );
    let calls = git.calls.borrow();
    assert!(
        !calls
            .iter()
            .any(|call| is_command(call, "rebase") || is_command(call, "push"))
    );
}
