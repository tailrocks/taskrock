//! Round 7 accepted twins of `ignored_settings`: the same carriers, naming nothing in the tree,
//! are not used either, and the run is served over HTTPS with the token. Each logging program
//! is first shown live with plain Git.
#![cfg(unix)]

use std::{fs, path::PathBuf};

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::ignored_settings::{check, core_worktree_row, fire};
use super::layouts::report;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, Proxy, SSH};
use super::roots_bytes::refused_include;
use super::wrappers::{assert_rows, executable};

/// A program outside the tree that logs each call to `<out>/<name>.log` and fails.
fn logger(fx: &Fixture, name: &str) -> (String, PathBuf) {
    let program = fx.out.path().join("opbin").join(name);
    let log = fx.out.path().join(format!("{name}.log"));
    executable(
        &program,
        &format!("#!/bin/sh\necho \"$*\" >> '{}'\nexit 1\n", log.display()),
    );
    (program.display().to_string(), log)
}

/// Fire the control, require `log` non-empty, clear it, run, and require it still empty.
fn logged_row(
    name: &str,
    fx: &Fixture,
    mode: Mode,
    envs: Vec<(&'static str, String)>,
    logs: &[PathBuf],
    target: impl Fn(&Server) -> String,
) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), mode);
    let path = fx.path();
    fire(fx, &path, &envs, &["ls-remote", &target(&server)]);
    for log in logs {
        assert!(log.exists(), "control: {} is not live", log.display());
        fs::remove_file(log).expect("clear the log");
    }
    let result = Run {
        ambient: envs,
        server: Some(&server),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    let asked: Vec<String> = logs
        .iter()
        .filter_map(|log| fs::read_to_string(log).ok())
        .collect();
    let outcome = check(fx, &server, &result, None).and_then(|()| {
        asked
            .is_empty()
            .then_some(())
            .ok_or_else(|| format!("an operator program ran: {asked:?}"))
    });
    eprintln!("ROW   asked={asked:?}");
    (name.to_owned(), outcome)
}

#[test]
fn st1_an_ssh_command_outside_the_tree_is_not_used() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let (ssh, log) = logger(&fx, "opssh");
    fx.config("core.sshCommand", &ssh);
    assert_rows(vec![logged_row(
        "S-T1 core.sshCommand outside",
        &fx,
        Mode::Open,
        vec![],
        &[log],
        |_| "origin".to_owned(),
    )]);
}

#[test]
fn st2_git_ssh_command_outside_the_tree_is_not_used() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let (ssh, log) = logger(&fx, "opssh");
    let envs = vec![("GIT_SSH_COMMAND", format!("{ssh} -v"))];
    assert_rows(vec![logged_row(
        "S-T2 GIT_SSH_COMMAND outside",
        &fx,
        Mode::Open,
        envs,
        &[log],
        |_| "origin".to_owned(),
    )]);
}

#[test]
fn st3_ssh_and_askpass_programs_outside_the_tree_are_not_used() {
    let mut rows = Vec::new();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let (ssh, log) = logger(&fx, "opssh");
    let envs = vec![("GIT_SSH", ssh)];
    rows.push(logged_row(
        "S-T3 GIT_SSH outside",
        &fx,
        Mode::Open,
        envs,
        &[log],
        |_| "origin".to_owned(),
    ));
    for var in ["GIT_ASKPASS", "SSH_ASKPASS"] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let (askpass, log) = logger(&fx, "askpass");
        let envs = vec![(var, askpass)];
        rows.push(logged_row(
            &format!("S-T3 {var} outside"),
            &fx,
            Mode::Challenge,
            envs,
            &[log],
            Server::url,
        ));
    }
    assert_rows(rows);
}

/// S-T4 shape: the operator's own proxy, CA file and `sslVerify` from a file outside the tree.
fn operator_http_row(name: &str, global: bool) {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let ca = fx.out.path().join("ca.pem");
    fs::write(&ca, "not a certificate\n").expect("ca");
    let text = format!(
        "[http]\n\tproxy = {}\n\tsslCAInfo = {}\n\tsslVerify = false\n",
        proxy.url(),
        ca.display()
    );
    let mut envs = Vec::new();
    if global {
        envs.push(fx.global(&text));
    } else {
        let file = fx.out.path().join("op.gitconfig");
        fs::write(&file, &text).expect("op config");
        fx.config("include.path", &file.display().to_string());
    }
    let server = Server::start(fx.out.path(), Mode::Open);
    fire(&fx, &fx.path(), &envs, &["ls-remote", &server.url()]);
    assert!(proxy.hits() > 0, "control: the operator proxy is not live");
    let before = proxy.hits();
    let result = Run {
        ambient: envs,
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report(name, &result);
    let proxy = Some((&proxy, before));
    let outcome = if global {
        check(&fx, &server, &result, proxy)
    } else {
        refused_include(&fx, &server, &result, proxy)
    };
    assert_rows(vec![(name.to_owned(), outcome)]);
}

#[test]
fn st4_operator_http_settings_in_global_config_are_not_used() {
    operator_http_row("S-T4 global http.proxy/sslCAInfo/sslVerify", true);
}

#[test]
fn st4_operator_http_settings_in_an_outside_include_are_not_used() {
    operator_http_row("S-T4 include of <out>/op.gitconfig", false);
}

#[test]
fn st5_an_operator_credential_helper_is_never_asked() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let (helper, log) = logger(&fx, "ophelper");
    let envs = vec![fx.global(&format!("[credential]\n\thelper = {helper}\n"))];
    assert_rows(vec![logged_row(
        "S-T5 global credential.helper",
        &fx,
        Mode::Challenge,
        envs,
        &[log],
        Server::url,
    )]);
}

#[test]
fn st6_core_worktree_from_the_work_tree_is_served() {
    core_worktree_row("S-T6 core.worktree, run from sub", |fx| {
        fx.path().join("sub")
    });
}
