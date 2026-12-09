//! A restack must not run a program that the pull request controls. Each `refuses_*` test
//! plants a tracked program, points config at it, and asserts that the marker the program
//! writes (outside the work tree) never appears. The `control_*` tests prove that operator
//! config outside the work tree keeps working through the production spawner.
#![cfg(unix)]

use std::{fs, os::unix::fs::PermissionsExt};

use crate::error::Error;

use super::super::Git;
use super::operator_git::{FAIL, Fixture, HTTPS, NO_ATTRIBUTES, Proxy, SSH};
use super::real_git::{Repo, git};

#[test]
fn refuses_ssh_command_from_repository_config() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("core.sshCommand", "./prog");
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "core.sshcommand");
}

#[test]
fn refuses_credential_helper_from_repository_config() {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    fx.config("http.proxy", &proxy.url());
    fx.config("credential.helper", "!./prog");
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "credential.helper");
}

#[test]
fn refuses_gpg_program_from_repository_config() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    fx.config("commit.gpgSign", "true");
    fx.config("gpg.program", "./prog");
    let result = fx.run(&[], true);
    fx.assert_refused_unrun(&result, "gpg.program");
}

#[test]
fn refuses_clean_filter_from_repository_config() {
    let fx = Fixture::new("cat\n", "f filter=x\n", HTTPS);
    // `status` stays clean for a skip-worktree file; only `hash-object` applies the filter.
    // The filter is configured last so that setup never runs it.
    fs::write(fx.path().join("f"), "local\n").expect("local edit");
    assert!(git(&fx.path(), &["update-index", "--skip-worktree", "f"]));
    fx.config("filter.x.clean", "./prog");
    let result = fx.run(&[], true);
    fx.assert_refused_unrun(&result, "filter.x.clean");
}

#[test]
fn refuses_merge_driver_from_repository_config() {
    let fx = Fixture::new(FAIL, "f merge=x\n", HTTPS);
    fx.config("merge.x.driver", "./prog %O %A %B");
    let result = fx.run(&[], true);
    fx.assert_refused_unrun(&result, "merge.x.driver");
}

#[test]
fn refuses_textconv_from_repository_config() {
    let fx = Fixture::new("cat \"$1\"\n", "f diff=x\n", HTTPS);
    fx.config("diff.x.textconv", "./prog");
    let result = fx.run(&[], true);
    fx.assert_refused_unrun(&result, "diff.x.textconv");
}

#[test]
fn refuses_include_path_of_a_tracked_file_from_repository_config() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("include.path", "../tracked.gitconfig");
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "include.path");
}

#[test]
fn refuses_includeif_onbranch_of_a_tracked_file_from_repository_config() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("includeIf.onbranch:feat/**.path", "../tracked.gitconfig");
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "includeif.onbranch:feat/**.path");
}

#[test]
fn refuses_global_program_that_lives_in_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let inside = fx.path().join("prog");
    let global = fx.global(&format!("[core]\n\tsshCommand = {}\n", inside.display()));
    let result = fx.run(&[global], false);
    fx.assert_refused_unrun(&result, "core.sshcommand");
}

#[test]
fn network_operations_do_not_resolve_a_relative_program_in_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let global = fx.global("[core]\n\tsshCommand = ./prog\n");
    let result = fx.run(&[global], false);
    assert!(!fx.marker().exists(), "the tracked program ran: {result:?}");
    assert!(matches!(result, Err(Error::Refused(_))), "{result:?}");
    fx.assert_untouched();
}

#[test]
fn network_operations_refuse_an_ssh_program_from_the_environment_inside_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let inside = fx.path().join("prog").display().to_string();
    let result = fx.run(&[("GIT_SSH_COMMAND", inside)], false);
    fx.assert_refused_unrun(&result, "GIT_SSH_COMMAND");
}

#[test]
fn content_operations_ignore_config_injected_through_the_environment() {
    let fx = Fixture::new(FAIL, "f merge=x\n", HTTPS);
    let injected = [
        ("GIT_CONFIG_COUNT", "1".to_owned()),
        ("GIT_CONFIG_KEY_0", "merge.x.driver".to_owned()),
        ("GIT_CONFIG_VALUE_0", "./prog".to_owned()),
    ];
    let result = fx.run(&injected, true);
    assert!(!fx.marker().exists(), "the tracked program ran: {result:?}");
    assert!(matches!(result, Err(Error::Refused(_))), "{result:?}");
    fx.assert_untouched();
}

#[test]
fn refuses_program_keys_the_other_tests_do_not_reach() {
    let rows = [
        ("core.askPass", "./prog"),
        ("core.alternateRefsCommand", "./prog"),
        ("core.pager", "./prog"),
        ("core.editor", "./prog"),
        ("core.fsmonitor", "./prog"),
        ("core.hooksPath", ".githooks"),
        ("credential.https://github.com.helper", "!./prog"),
        ("gpg.ssh.program", "./prog"),
        ("filter.x.smudge", "./prog"),
    ];
    assert_eq!(rows.len(), 9, "the table must keep all nine keys");
    let mut failing = Vec::new();
    for (key, value) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        fx.config(key, value);
        let result = fx.run(&[], true);
        let named = matches!(&result, Err(Error::Refused(text)) if text.to_lowercase().contains(&key.to_lowercase()));
        if !named || fx.head() != fx.old {
            failing.push(format!("{key}: {result:?}"));
        }
    }
    assert!(
        failing.is_empty(),
        "not refused by key:\n{}",
        failing.join("\n")
    );
}

#[test]
fn control_global_ssh_program_outside_the_work_tree_serves_fetch_and_push() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.out.path().join("sshwrap");
    let bare = fx.bare();
    let body = format!(
        "#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' \"$last\" >> '{marker}'\n\
         case \"$last\" in\n git-upload-pack*) exec git upload-pack '{bare}';;\n \
         git-receive-pack*) exec git receive-pack '{bare}';;\nesac\nexit 1\n",
        marker = fx.marker().display(),
        bare = bare.display()
    );
    fs::write(&wrapper, body).expect("wrapper");
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).expect("chmod");
    let global = fx.global(&format!(
        "[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n",
        wrapper.display()
    ));
    let result = fx.run(&[global], false);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let seen = fs::read_to_string(fx.marker()).expect("wrapper ran");
    assert!(
        seen.contains("git-upload-pack"),
        "fetch skipped the operator program: {seen}"
    );
    assert!(
        seen.contains("git-receive-pack"),
        "push skipped the operator program: {seen}"
    );
    let pushed = Repo(bare)
        .run(&["rev-parse", "refs/heads/feat/child"])
        .expect("pushed ref");
    assert_eq!(pushed.text.trim(), fx.head());
    assert_ne!(fx.head(), fx.old, "the branch was restacked");
}

#[test]
fn control_global_credential_helper_outside_the_work_tree_still_runs() {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[http]\n\tproxy = {}\n[credential]\n\thelper = !{}\n",
        proxy.url(),
        fx.outside_prog().display()
    ));
    let result = fx.run(&[global], false);
    assert!(
        fx.marker().exists(),
        "the operator credential helper never ran: {result:?}"
    );
    assert!(matches!(result, Err(Error::Refused(_))), "{result:?}");
}

#[test]
fn control_plain_repository_restacks() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let result = fx.run(&[], true);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let pushed = Repo(fx.bare())
        .run(&["rev-parse", "refs/heads/feat/child"])
        .expect("ref");
    assert_eq!(pushed.text.trim(), fx.head());
    assert_ne!(fx.head(), fx.old);
    assert!(!fx.marker().exists());
}
