//! Round 5: the restack starts from the head GitHub reported, fetched into the private
//! repository; a rerun after a push changes nothing; the committer comes from the operator.
#![cfg(unix)]

use std::fs;

use crate::error::Error;

use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES, SSH};
use super::real_git::{Repo, git};
use super::wrappers::{check_served, check_served_as, net_log, network_log, pushed_by};

#[test]
fn moved_remote_head_refuses() {
    let control = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    check_served(&control, &control.run(&[])).expect("control");

    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let repo = Repo(fx.path());
    let tree = format!("{}^{{tree}}", fx.old);
    let made = repo.run(&["commit-tree", &tree, "-p", &fx.old, "-m", "moved"]);
    let moved = made.expect("commit-tree").text.trim().to_owned();
    let bare = fx.bare().display().to_string();
    let target = format!("{moved}:refs/heads/feat/child");
    assert!(git(&fx.path(), &["push", "-q", "-f", &bare, &target]));
    let result = fx.run(&[network_log(&fx)]);
    assert!(
        matches!(&result, Err(Error::Refused(text)) if text.contains("moved")),
        "{result:?}"
    );
    assert!(!net_log(&fx).contains(" push "), "{}", net_log(&fx));
    assert_eq!(fx.pushed(), moved, "the run pushed");
    fx.assert_untouched();
}

#[test]
fn rerun_after_push_is_a_no_op() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let ambient = [network_log(&fx)];
    check_served(&fx, &fx.run(&ambient)).expect("first run restacks and pushes");
    let new = fx.pushed();
    fs::remove_file(fx.out.path().join("net.log")).expect("log");
    let result = fx.run_at(&ambient, &new);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let log = net_log(&fx);
    assert!(log.contains(" fetch "), "never fetched: {log}");
    assert!(!log.contains(" push "), "pushed again: {log}");
    assert_eq!(fx.pushed(), new);
    pushed_by(&fx, COMMITTER).expect("the first push stays");
}

#[test]
fn identity_from_environment_only() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    assert!(git(&fx.path(), &["config", "--unset", "user.name"]));
    assert!(git(&fx.path(), &["config", "--unset", "user.email"]));
    let ambient = vec![
        ("GIT_COMMITTER_NAME", "Env Committer".to_owned()),
        ("GIT_COMMITTER_EMAIL", "env@example.com".to_owned()),
    ];
    check_served_as(&fx, &fx.run(&ambient), "env@example.com").expect("served");
    let log = Repo(fx.bare()).run(&["log", "-1", "--format=%cn <%ce>", "refs/heads/feat/child"]);
    assert_eq!(
        log.expect("log").text.trim(),
        "Env Committer <env@example.com>"
    );
}
