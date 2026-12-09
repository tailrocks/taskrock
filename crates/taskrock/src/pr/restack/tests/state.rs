//! The order of the Git calls, the states that are refused before any of them, and the
//! minimum Git version.

use crate::gh::FakeGh;

use super::support::{PARENT, Script, gh, is_command, link, ok};

#[test]
fn equal_pairs_push_with_lease() {
    let git = Script::new("1: a = 1: b same", true);
    assert_eq!(
        super::super::run(&gh(), &link(), Some(PARENT), &git).expect("restack"),
        0
    );
    let calls = git.calls.borrow();
    let rebase =
        format!("private: rebase --no-update-refs --onto refs/remotes/origin/main {PARENT}");
    let push = "network: push --no-follow-tags --recurse-submodules=no \
         --force-with-lease=refs/heads/feat/child:oldhead https://github.com/o/r.git newhead:refs/heads/feat/child";
    for want in [rebase.as_str(), push] {
        assert!(
            calls.iter().any(|call| call == want),
            "{want} in {calls:#?}"
        );
    }
}

fn refused(fixture: &str) {
    let gh = FakeGh::new()
        .ok("pulls/5", fixture)
        .ok("auth token", "gho_fixture\n");
    let git = Script::with(Vec::new());
    let error = super::super::run(&gh, &link(), Some(PARENT), &git).expect_err("refused");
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
    let error = super::super::run(&gh(), &link(), Some(PARENT), &git)
        .expect_err("post-rebase HEAD failure");
    assert!(
        error.to_string().contains("git rev-parse HEAD failed"),
        "{error}"
    );
    assert!(!git.ran("push"));
}

// Test review A17 (D4), round 8: Git older than 2.41 has no `GIT_ATTR_SOURCE`.

#[test]
fn old_git_is_refused() {
    for (version, accepted) in [
        ("git version 2.39.5 (Apple Git-154)\n", false),
        ("git version 2.9.5\n", false),
        ("not a version\n", false),
        ("git version 2.40.0\n", false),
        // Round 8, decision 6 (security review 7 finding 3): `GIT_ATTR_SOURCE` came in 2.41.
        ("git version 2.40.1\n", false),
        ("git version 2.41.0\n", true),
        ("git version 2.100.0\n", true),
    ] {
        let git = Script::new("1: a = 1: b same", true);
        git.set("operator: version", 0, version);
        let result = super::super::run(&gh(), &link(), Some(PARENT), &git);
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
    for _ in ["--onto-from", "default branch"] {
        git.replies
            .borrow_mut()
            .push(("private: merge-base --is-ancestor".into(), ok("")));
    }
    assert_eq!(
        super::super::run(&gh(), &link(), Some(PARENT), &git).expect("no-op"),
        0
    );
    let calls = git.calls.borrow();
    assert!(
        !calls
            .iter()
            .any(|call| is_command(call, "rebase") || is_command(call, "push"))
    );
}
