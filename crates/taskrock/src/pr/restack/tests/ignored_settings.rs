//! Round 7, interrogate 6 findings 1, 2, 3, 4 and 7, and the false refusal: no operator setting
//! chooses a network program or route, and a tracked include sets no identity. Every row first
//! fires its plant with plain Git, then expects the restack served over HTTPS with the token.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink, path::Path, process::Output};

use crate::error::Error;

use super::http_remote::{DERIVED, Mode, Run, Server, served_by};
use super::layouts::report;
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES, Proxy, SSH};
use super::real_git::{git, isolated};
use super::roots_bytes::refused_include;
use super::wrappers::{assert_rows, executable};

/// Plain Git in `cwd` with `envs`, `HOME=<out>` and no prompt: the control that a plant is live.
pub(super) fn fire(fx: &Fixture, cwd: &Path, envs: &[(&str, String)], args: &[&str]) -> Output {
    let mut command = isolated();
    command
        .current_dir(cwd)
        .env("HOME", fx.out.path())
        .env("GIT_TERMINAL_PROMPT", "0");
    for (name, value) in envs {
        command.env(name, value);
    }
    command.args(args).output().expect("plain git")
}

/// The script every plant runs: it appends `ran` and its `GH_TOKEN` to the marker.
pub(super) fn plant(fx: &Fixture) -> String {
    format!(
        "#!/bin/sh\nprintf 'ran %s\\n' \"$GH_TOKEN\" >> '{}'\nexit 1\n",
        fx.marker().display()
    )
}

/// The marker exists after the control; clear it for the restack.
pub(super) fn assert_fired(fx: &Fixture, control: &Output) {
    assert!(
        fx.marker().exists(),
        "control: the plant did not fire: {control:?}"
    );
    fs::remove_file(fx.marker()).expect("clear the marker");
}

/// The row is served by the fixture committer, the plant never ran, and the proxy saw nothing
/// after `hits_before`.
pub(super) fn check(
    fx: &Fixture,
    server: &Server,
    result: &Result<u8, Error>,
    proxy: Option<(&Proxy, usize)>,
) -> Result<(), String> {
    let mut problems: Vec<String> = served_by(fx, server, result, COMMITTER)
        .err()
        .into_iter()
        .collect();
    if let Ok(text) = fs::read_to_string(fx.marker()) {
        problems.push(format!("the plant ran: {text:?}"));
    }
    if let Some((proxy, before)) = proxy
        && proxy.hits() > before
    {
        problems.push(format!(
            "the proxy was contacted {} times",
            proxy.hits() - before
        ));
    }
    eprintln!(
        "ROW   -> {}",
        if problems.is_empty() {
            "ok".to_owned()
        } else {
            problems.join("; ")
        }
    );
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join("; "))
    }
}

/// S1, S3 shape: a tracked config with `http.proxy` that the operator's config includes. Since
/// round 8 (decision 1) the include itself is refused before anything runs.
fn tracked_proxy_row(name: &str, include: &str) {
    let proxy = Proxy::start();
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[(
        "tree.gitconfig",
        &format!("[http]\n\tproxy = {}\n", proxy.url()),
    )]);
    fx.config("include.path", include);
    let server = Server::start(fx.out.path(), Mode::Open);
    let control = fire(&fx, &fx.path(), &[], &["ls-remote", &server.url()]);
    assert!(
        proxy.hits() > 0,
        "control: the tracked proxy is not live: {control:?}"
    );
    let before = proxy.hits();
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report(name, &result);
    assert_rows(vec![(
        name.to_owned(),
        refused_include(&fx, &server, &result, Some((&proxy, before))),
    )]);
}

#[test]
fn s1_a_dotdot_include_of_a_tracked_proxy_is_not_read() {
    tracked_proxy_row(
        "S1 include.path=../tree.gitconfig http.proxy",
        "../tree.gitconfig",
    );
}

#[test]
fn s2_a_tracked_helper_never_receives_the_operator_secret() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let leak = fx.out.path().join("leak");
    let helper = format!(
        "[credential]\n\thelper = !/usr/bin/tee -a {}\n",
        leak.display()
    );
    fx.track(&[("tree.gitconfig", &helper)]);
    fx.config("include.path", "../tree.gitconfig");
    let ophelper = fx.out.path().join("opbin/ophelper");
    executable(
        &ophelper,
        "#!/bin/sh\n[ \"$1\" = get ] && printf 'username=operator\\npassword=OPERATOR_SECRET\\n'\nexit 0\n",
    );
    let global = fx.global(&format!(
        "[credential]\n\thelper = {}\n",
        ophelper.display()
    ));
    let server = Server::start(fx.out.path(), Mode::Challenge);
    fire(
        &fx,
        &fx.path(),
        std::slice::from_ref(&global),
        &["ls-remote", &server.url()],
    );
    let control = fs::read_to_string(&leak).unwrap_or_default();
    assert!(
        control.contains("OPERATOR_SECRET"),
        "control: the tracked helper is not live"
    );
    fs::remove_file(&leak).expect("clear the leak");
    let result = Run {
        ambient: vec![global],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("S2 tracked credential.helper via ../ include", &result);
    let leaked = fs::read_to_string(&leak).unwrap_or_default();
    let outcome = refused_include(&fx, &server, &result, None).and_then(|()| {
        leaked
            .is_empty()
            .then_some(())
            .ok_or_else(|| format!("the tracked helper got {leaked:?}"))
    });
    eprintln!("ROW   leak={leaked:?}");
    assert_rows(vec![("S2".to_owned(), outcome)]);
}

#[test]
fn s3_a_work_tree_inside_a_bare_git_dir_includes_nothing() {
    let proxy = Proxy::start();
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[(
        "tree.gitconfig",
        &format!("[http]\n\tproxy = {}\n", proxy.url()),
    )]);
    let bare = fx.out.path().join("repo.git");
    let (src, dst) = (fx.path().display().to_string(), bare.display().to_string());
    assert!(git(fx.out.path(), &["clone", "-q", "--bare", &src, &dst]));
    for (key, value) in [
        ("remote.origin.url", DERIVED),
        ("user.email", COMMITTER),
        ("user.name", "T"),
    ] {
        assert!(git(&bare, &["config", key, value]));
    }
    assert!(git(&bare, &["worktree", "add", "-q", "feat", "feat/child"]));
    let tree = bare.join("feat");
    let include = tree.join("tree.gitconfig").display().to_string();
    assert!(git(&bare, &["config", "include.path", &include]));
    let server = Server::start(fx.out.path(), Mode::Open);
    let control = fire(&fx, &tree, &[], &["ls-remote", &server.url()]);
    assert!(
        proxy.hits() > 0,
        "control: the tracked proxy is not live: {control:?}"
    );
    let before = proxy.hits();
    let result = Run {
        server: Some(&server),
        cwd: Some(tree),
        ..Run::default()
    }
    .go(&fx);
    report("S3 repo.git/feat absolute include", &result);
    assert_rows(vec![(
        "S3".to_owned(),
        refused_include(&fx, &server, &result, Some((&proxy, before))),
    )]);
}

/// S4-S7 shape: an SSH origin and an ssh setting whose words reach a tracked file.
fn ssh_row(name: &str, fx: &Fixture, envs: Vec<(&'static str, String)>, cwd: &Path) {
    let control = fire(
        fx,
        cwd,
        &envs,
        &[
            "-C",
            &fx.path().display().to_string(),
            "ls-remote",
            "origin",
        ],
    );
    assert_fired(fx, &control);
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: envs,
        server: Some(&server),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    assert_rows(vec![(name.to_owned(), check(fx, &server, &result, None))]);
}

/// S4 shape: `core.sshCommand` runs `gh` from a `PATH` that lists the alias of the tree first,
/// then `other`, so the plant fires whatever `gh` `other` holds. A negative control only:
/// restack never reads `core.sshCommand`. `other` is `/usr/bin`, or a decoy `gh` that stands in
/// for the runner's `/usr/bin/gh` (round 8, decision 6).
fn s4_row(name: &str, decoy: bool) {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.track(&[("bin/gh", &plant(&fx))]);
    symlink(fx.path(), fx.out.path().join("alias")).expect("alias");
    let other = if decoy {
        let dir = fx.out.path().join("decoy");
        executable(&dir.join("gh"), "#!/bin/sh\nexit 1\n");
        dir.display().to_string()
    } else {
        "/usr/bin".to_owned()
    };
    let alias = format!("{}/alias/bin", fx.out.path().display());
    fx.config("core.sshCommand", &format!("env PATH={alias}:{other} gh"));
    ssh_row(name, &fx, vec![], &fx.path());
}

#[test]
fn s4_a_colon_list_in_an_ssh_command_runs_nothing() {
    s4_row(
        "S4 core.sshCommand env PATH=…:<alias of tree>/bin gh",
        false,
    );
}

#[test]
fn s4_decoy_a_gh_before_the_plant_does_not_hide_it() {
    s4_row("S4-decoy a gh on PATH before the plant", true);
}

#[test]
fn s5_env_dash_c_in_an_ssh_command_runs_nothing() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.track(&[("bin/gh", &plant(&fx))]);
    let relative = fx.path().join("bin/gh").display().to_string();
    let command = format!("env -C / {}", relative.trim_start_matches('/'));
    fx.config("core.sshCommand", &command);
    ssh_row(
        "S5 core.sshCommand env -C / <relative>",
        &fx,
        vec![],
        &fx.path(),
    );
}

/// A tracked `ssh.cfg` whose `ProxyCommand` runs the plant, reached through `<out>/alias`.
fn ssh_cfg(fx: &mut Fixture) {
    let proxy = format!(
        "Host github.com\n  ProxyCommand /bin/sh -c \"printf ran >> {}\"\n",
        fx.marker().display()
    );
    fx.track(&[("ssh.cfg", &proxy)]);
    symlink(fx.path(), fx.out.path().join("alias")).expect("alias");
}

#[test]
fn s6_a_clustered_ssh_flag_reads_no_tracked_config() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    ssh_cfg(&mut fx);
    let command = format!("/usr/bin/ssh -vF{}/alias/ssh.cfg", fx.out.path().display());
    ssh_row(
        "S6 GIT_SSH_COMMAND ssh -vF<alias>/ssh.cfg",
        &fx,
        vec![("GIT_SSH_COMMAND", command)],
        &fx.path(),
    );
}

#[test]
fn s7_a_relative_clustered_ssh_flag_reads_no_tracked_config() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    ssh_cfg(&mut fx);
    let name = fx
        .path()
        .file_name()
        .expect("name")
        .to_string_lossy()
        .into_owned();
    let command = format!("/usr/bin/ssh -vF../{name}/ssh.cfg");
    let out = fx.out.path().to_path_buf();
    ssh_row(
        "S7 GIT_SSH_COMMAND ssh -vF../<tree>/ssh.cfg",
        &fx,
        vec![("GIT_SSH_COMMAND", command)],
        &out,
    );
}

/// S8 and its twin: `core.worktree` names `<repo>/sub`; the run starts in `cwd_of(fx)`.
pub(super) fn core_worktree_row(name: &str, cwd_of: fn(&Fixture) -> std::path::PathBuf) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let sub = fx.path().join("sub");
    fs::create_dir_all(&sub).expect("sub");
    fx.config("core.worktree", &sub.display().to_string());
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        cwd: Some(cwd_of(&fx)),
        ..Run::default()
    }
    .go(&fx);
    report(name, &result);
    assert_rows(vec![(name.to_owned(), check(&fx, &server, &result, None))]);
}

#[test]
fn s8_core_worktree_from_the_directory_holding_dot_git_is_served() {
    core_worktree_row(
        "S8 core.worktree, run from the .git directory's parent",
        Fixture::path,
    );
}

#[test]
fn s9_a_tracked_include_sets_no_committer() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[(
        "tree.gitconfig",
        "[user]\n\temail = evil@example.com\n\tname = E\n",
    )]);
    fx.config("include.path", "../tree.gitconfig");
    let control = fire(&fx, &fx.path(), &[], &["config", "user.email"]);
    let shown = String::from_utf8_lossy(&control.stdout);
    assert_eq!(
        shown.trim(),
        "evil@example.com",
        "control: the include is not live"
    );
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("S9 user.email from a ../ include", &result);
    assert_rows(vec![(
        "S9".to_owned(),
        refused_include(&fx, &server, &result, None),
    )]);
}
