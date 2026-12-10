//! Round 5: the rebase and its checks run in a private repository that reads no operator or pull
//! request config, so nothing in the operator's repository config, or selected by the pull
//! request's attributes, can start a program. Each test first runs a control without the
//! planted setting, which must push, and then the planted run.
#![cfg(unix)]

use std::fs;

use crate::{error::Error, scratch::Scratch};

use super::super::{Git, Place, RealGit};
use super::layouts::{git_wrapper, path_of};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path, commit, rev};
use super::real_git::{Repo, git};
use super::wrappers::{assert_rows, check_served, network_probe};

/// Run `plant` on a fresh fixture after a control run without it; both must push cleanly.
fn served_rows(
    attributes: &str,
    prog: &str,
    rows: &[&str],
    plant: impl Fn(&mut Fixture, &str),
) -> Vec<(String, Result<(), String>)> {
    let control = Fixture::new(prog, attributes, SSH);
    let result = control.run(&[]);
    check_served(&control, &result).expect("control");
    rows.iter()
        .map(|row| {
            let mut fx = Fixture::new(prog, attributes, SSH);
            let ambient: Vec<(&str, String)> = Vec::new();
            plant(&mut fx, row);
            let result = fx.run(&ambient);
            ((*row).to_owned(), check_served(&fx, &result))
        })
        .collect()
}

// Interrogate 2: `hook.<name>.command` runs on the events of the rebase, fetch and push.

#[test]
fn config_hooks_never_run() {
    let events = [
        "post-rewrite",
        "reference-transaction",
        "pre-push",
        "pre-rebase",
        "post-checkout",
    ];
    assert_rows(served_rows(NO_ATTRIBUTES, FAIL, &events, |fx, event| {
        fx.config("hook.x.command", &fx.tracked_prog());
        fx.config("hook.x.event", event);
    }));
}

// Interrogate 3: a signed push runs `gpg.ssh.defaultKeyCommand`.

#[test]
fn ssh_signing_key_command_never_runs() {
    assert_rows(served_rows(
        NO_ATTRIBUTES,
        FAIL,
        &["signed push"],
        |fx, _| {
            assert!(git(&fx.bare(), &["config", "receive.certNonceSeed", "s"]));
            fx.config("push.gpgSign", "true");
            fx.config("gpg.format", "ssh");
            fx.config("gpg.ssh.defaultKeyCommand", &fx.tracked_prog());
        },
    ));
}

// Interrogate 4: the pull request's attributes select a driver that operator config defines.

#[test]
fn pr_attributes_select_no_operator_merge_driver() {
    let control = Fixture::new(FAIL, "f merge=x\n", SSH);
    let result = control.run(&[]);
    assert!(
        matches!(result, Err(Error::Refused(_))),
        "control: {result:?}"
    );
    let fx = Fixture::new(FAIL, "f merge=x\n", SSH);
    let ambient: Vec<(&str, String)> = Vec::new();
    let driver = format!("{} %O %A %B", fx.outside_prog().display());
    fx.config("merge.x.driver", &driver);
    let result = fx.run(&ambient);
    assert!(
        !fx.marker().exists(),
        "the operator merge driver ran: {result:?}"
    );
    assert!(matches!(result, Err(Error::Refused(_))), "{result:?}");
    fx.assert_not_pushed();
}

#[test]
fn pr_attributes_select_no_operator_filter_or_textconv() {
    let mut rows = served_rows("f filter=x\n", "cat\n", &["filter"], |fx, _| {
        let prog = fx.outside_prog().display().to_string();
        fx.config("filter.x.clean", &prog);
        fx.config("filter.x.smudge", &prog);
    });
    rows.extend(served_rows(
        "f diff=x\n",
        "cat \"$1\"\n",
        &["textconv"],
        |fx, _| {
            fx.config("diff.x.textconv", &fx.outside_prog().display().to_string());
        },
    ));
    assert_rows(rows);
}

// Interrogate 10: a husky-style `core.hooksPath` in `.git/config` is ignored, not refused.

#[test]
fn husky_hooks_path_is_ignored() {
    assert_rows(served_rows(
        NO_ATTRIBUTES,
        FAIL,
        &[".githooks"],
        |fx, dir| {
            let hook = format!("#!/bin/sh\nexec '{}'\n", fx.tracked_prog());
            let hooks: Vec<(String, String)> = [
                "pre-rebase",
                "post-rewrite",
                "post-checkout",
                "reference-transaction",
                "pre-push",
            ]
            .iter()
            .map(|event| (format!("{dir}/{event}"), hook.clone()))
            .collect();
            let files: Vec<(&str, &str)> = hooks
                .iter()
                .map(|(n, t)| (n.as_str(), t.as_str()))
                .collect();
            fx.track(&files);
            fx.config("core.hooksPath", dir);
        },
    ));
}

// Security review 4, finding 2: variables that move Git to a tracked common or object directory.

#[test]
fn git_common_and_object_directories_from_the_tree_are_ignored() {
    let rows = ["GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"];
    let mut outcomes = Vec::new();
    for name in rows {
        let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let mut ambient: Vec<(&str, String)> = Vec::new();
        let config = format!("[core]\n\tsshCommand = {}\n", fx.outside_prog().display());
        fx.track(&[("cd/config", &config), ("cd/objects/.keep", "")]);
        let dir = fx.path().join(if name == "GIT_COMMON_DIR" {
            "cd"
        } else {
            "cd/objects"
        });
        ambient.push((name, dir.display().to_string()));
        let result = fx.run(&ambient);
        outcomes.push((name.to_owned(), check_served(&fx, &result)));
    }
    assert_rows(outcomes);
}

// Security review 4, finding 3: remote program keys of the repository config.

#[test]
fn remote_upload_and_receive_pack_are_not_forwarded() {
    let keys = ["remote.origin.uploadpack", "remote.origin.receivepack"];
    assert_rows(served_rows(NO_ATTRIBUTES, FAIL, &keys, |fx, key| {
        fx.config(key, &fx.tracked_prog());
    }));
}

#[test]
fn partial_clone_never_lazy_fetches() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let ambient: Vec<(&str, String)> = Vec::new();
    let source = Scratch::new("restack-lazy-source").expect("scratch");
    let src = source.path();
    assert!(git(src, &["init", "-q", "-b", "main"]));
    assert!(git(src, &["config", "user.email", "t@example.com"]));
    assert!(git(src, &["config", "user.name", "T"]));
    std::fs::write(src.join("only"), "only\n").expect("file");
    commit(src, &["only"], "only in the promisor remote");
    let missing = rev(src);
    let lazy = fx.out.path().join("lazy.git");
    let lazy_text = lazy.display().to_string();
    assert!(git(src, &["clone", "-q", "--bare", ".", &lazy_text]));
    fx.config("core.repositoryformatversion", "1");
    fx.config("extensions.partialClone", "lazy");
    fx.config("remote.lazy.url", &lazy_text);
    fx.config("remote.lazy.promisor", "true");
    fx.config("remote.lazy.uploadpack", &fx.tracked_prog());
    let result = fx.run_onto(&ambient, &missing);
    assert!(
        !fx.marker().exists(),
        "a lazy fetch ran the tracked program: {result:?}"
    );
    assert!(matches!(result, Err(Error::Refused(_))), "{result:?}");
    fx.assert_not_pushed();
}

// Test review A8: network commands run from an empty directory, so a bare operand names nothing.

#[test]
fn network_spawns_run_in_an_empty_directory() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let log = fx.out.path().join("cwd.log");
    let prelude = format!(
        "pwd >> '{0}'; [ -e prog ] && echo visible >> '{0}'",
        log.display()
    );
    let result = fx.run(&[network_probe(&fx, &prelude)]);
    let seen = fs::read_to_string(&log).unwrap_or_default();
    assert!(
        seen.contains("restack-empty"),
        "not the empty directory: {seen}"
    );
    assert!(!seen.contains("visible"), "the cwd held the work tree");
    check_served(&fx, &result).expect("served");
}

// The private work tree holds the pull request's files, so no Git command starts inside it.

#[test]
fn private_spawns_start_in_an_empty_directory() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let log = fx.out.path().join("cwd.log");
    let prelude = format!("printf '%s %s\\n' \"$PWD\" \"$*\" >> '{}'", log.display());
    let wrapper = git_wrapper(&fx, "cwdbin", &prelude);
    let path = path_of(&[wrapper.parent().expect("dir")]);
    let result = fx.run(&[("PATH", path)]);
    check_served(&fx, &result).expect("served");
    let seen = fs::read_to_string(&log).expect("log");
    for command in [
        "init",
        "mktree",
        "checkout",
        "rebase",
        "range-diff",
        "merge-tree",
    ] {
        let word = format!(" {command} ");
        let spawns: Vec<&str> = seen
            .lines()
            .filter(|line| format!("{line} ").contains(&word))
            .collect();
        assert!(!spawns.is_empty(), "control: no {command} in {seen}");
        assert!(
            spawns.iter().all(|line| line
                .split(' ')
                .next()
                .is_some_and(|dir| dir.contains("restack-empty"))),
            "{command} did not start in the empty directory: {spawns:?}"
        );
    }
}

// Test review A1: the private rebase reads no attributes from the pull request's tree.

#[test]
fn private_rebase_ignores_tracked_attributes() {
    let fx = Fixture::new(FAIL, "f merge=union\n", SSH);
    let path = fx.path();
    let sha = |name: &str| {
        let out = Repo(path.clone()).run(&["rev-parse", name]).expect("rev");
        out.text.trim().to_owned()
    };
    let (main, base) = (sha("main"), sha("main~1"));
    let env = vec![
        ("PATH".into(), absolute_path()),
        ("HOME".into(), fx.out.path().into()),
    ];
    let git = RealGit::with_env(env, Some(path.clone()));
    let checkout = git.run(Place::Private, &["checkout", "-q", "--detach", &fx.old]);
    assert!(checkout.is_ok_and(|out| out.success), "private checkout");
    let rebased = git
        .run(Place::Private, &["rebase", "-q", "--onto", &main, &base])
        .expect("spawn");
    assert!(
        !rebased.success,
        "a tracked merge=union attribute merged the conflict"
    );
}
