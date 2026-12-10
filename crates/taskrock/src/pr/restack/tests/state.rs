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
         --force-with-lease=refs/heads/feat/child:2222222222222222222222222222222222222222 https://github.com/o/r.git newhead:refs/heads/feat/child";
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
    for _ in [
        "head on the default branch",
        "--onto-from in the merged head",
    ] {
        git.replies
            .borrow_mut()
            .push(("private: merge-base --is-ancestor".into(), ok("")));
    }
    for list in [
        "private: rev-list refs/remotes/origin/main..2222",
        "private: rev-list 2222222222222222222222222222222222222222 ^refs/remotes/origin/main",
    ] {
        git.replies
            .borrow_mut()
            .push((list.into(), ok("oldcommit\n")));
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

/// Round 10, item 1: the head branch comes from the pull request, so the hint that the operator
/// may paste names it in single quotes, and a quote inside it is closed, escaped and reopened.
#[test]
fn the_update_hint_quotes_the_head_ref() {
    let hint = |branch| super::super::update_hint(branch, "0ld", "n3w");
    for (branch, quoted) in [
        ("feat/x$(id)", "feat/x$(id)"),
        ("a`id`", "a`id`"),
        ("a'b", "a'\\''b"),
        ("feat/child", "feat/child"),
    ] {
        let wanted = format!(
            "run: git fetch origin && test \"$(git rev-parse --verify 'refs/heads/{quoted}')\" = 0ld \
             && git switch '{quoted}' && git reset --keep n3w"
        );
        assert!(hint(branch).ends_with(&wanted), "{}", hint(branch));
    }
}

/// Round 10, item 3: every API request names `github.com`, as the token request, the fetch
/// and the push do, so a `GH_HOST` in the operator's environment cannot move it to another host.
#[test]
fn every_api_request_names_github_com() {
    let gh = gh();
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh, &link(), Some(PARENT), &git).expect("restack");
    let calls = gh.calls();
    let api: Vec<&str> = calls
        .iter()
        .map(|(args, _)| args.as_str())
        .filter(|args| args.starts_with("api "))
        .collect();
    assert_eq!(api.len(), 3, "{calls:?}");
    assert!(
        api.iter()
            .all(|args| args.starts_with("api --hostname github.com ")),
        "{calls:?}"
    );
}
