//! Round 6 helpers: operator layouts around the work tree (clones, enclosing checkouts), a
//! logging `git` first on `PATH`, and the per-row log the red and green runs record.
#![cfg(unix)]

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use crate::error::Error;

use super::http_remote::{Mode, Run, Server, served_by};
use super::operator_git::{COMMITTER, Fixture, SSH, absolute_path};
use super::real_git::git;
use super::wrappers::executable;

/// Print one row's actual outcome, so the red and green logs hold every row.
pub(super) fn report(row: &str, result: &Result<u8, Error>) {
    eprintln!("ROW {row}: {result:?}");
}

/// The run was refused with a text that holds every one of `parts`.
pub(super) fn refused_with(result: &Result<u8, Error>, parts: &[&str]) -> Result<(), String> {
    match result {
        Err(Error::Refused(text)) if parts.iter().all(|part| text.contains(part)) => Ok(()),
        other => Err(format!("wanted a refusal naming {parts:?}, got {other:?}")),
    }
}

/// The run was refused naming `parts`, the planted program never ran, and nothing was pushed.
/// Every problem is reported, and the marker is cleared for the next row.
pub(super) fn refused_unrun(
    fx: &Fixture,
    result: &Result<u8, Error>,
    parts: &[&str],
) -> Result<(), String> {
    let mut problems: Vec<String> = refused_with(result, parts).err().into_iter().collect();
    if fx.marker().exists() {
        fs::remove_file(fx.marker()).expect("clear the marker");
        problems.push("the planted program ran".to_owned());
    }
    if fx.pushed() != fx.old {
        problems.push("the run pushed".to_owned());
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

impl Fixture {
    /// Put the bare origin's `feat/child` back on the pull request head, so the next row of a
    /// table starts from the same state.
    pub(super) fn reset_origin(&self) {
        let bare = self.bare();
        assert!(git(
            &bare,
            &["update-ref", "refs/heads/feat/child", &self.old]
        ));
    }

    /// A clone of the operator repository at `dir`, on `feat/child`, with the same origin URL
    /// and committer, for layouts the fixture itself cannot have.
    pub(super) fn clone_into(&self, dir: &Path) -> PathBuf {
        let (from, to) = (self.path(), dir.display().to_string());
        let from = from.display().to_string();
        let parent = dir.parent().expect("parent");
        fs::create_dir_all(parent).expect("clone parent");
        assert!(git(parent, &["clone", "-q", &from, &to]));
        clone_settings(dir);
        dir.to_path_buf()
    }

    /// Run `program args` with `PATH=path` and `HOME=<out>`, assert that the plant wrote the
    /// marker, then clear it: the plant is live in this fixture.
    pub(super) fn assert_fires(&self, path: &str, program: &str, args: &[&str]) {
        let ran = Command::new("/usr/bin/env")
            .arg("-i")
            .arg(format!("PATH={path}"))
            .arg(format!("HOME={}", self.out.path().display()))
            .arg(program)
            .args(args)
            .current_dir(self.out.path())
            .output();
        assert!(
            self.marker().exists(),
            "control: {program} {args:?} with PATH={path} ran nothing: {ran:?}"
        );
        fs::remove_file(self.marker()).expect("clear the marker");
    }
}

/// The real `git` on the developer's absolute `PATH`.
pub(super) fn real_git() -> PathBuf {
    std::env::split_paths(&absolute_path())
        .map(|dir| dir.join("git"))
        .find(|candidate| candidate.is_file())
        .expect("a git on PATH")
}

/// A bash `git` at `<out>/<dir>/git` that runs `prelude`, then the real Git with its arguments.
pub(super) fn git_wrapper(fx: &Fixture, dir: &str, prelude: &str) -> PathBuf {
    let wrapper = fx.out.path().join(dir).join("git");
    let body = format!(
        "#!/bin/bash\nREAL='{}'\n{prelude}\nexec \"$REAL\" \"$@\"\n",
        real_git().display()
    );
    executable(&wrapper, &body);
    wrapper
}

/// `PATH` with `dirs` first, then the developer's absolute `PATH`.
pub(super) fn path_of(dirs: &[&Path]) -> String {
    let mut parts: Vec<String> = dirs.iter().map(|d| d.display().to_string()).collect();
    parts.push(absolute_path().to_string_lossy().into_owned());
    parts.join(":")
}

/// A clone (or submodule) of the operator repository made like the fixture: on `feat/child`,
/// with the fixture's origin URL and committer.
pub(super) fn clone_settings(dir: &Path) {
    assert!(git(dir, &["checkout", "-q", "feat/child"]));
    assert!(git(dir, &["remote", "set-url", "origin", SSH]));
    assert!(git(dir, &["config", "user.email", COMMITTER]));
    assert!(git(dir, &["config", "user.name", "T"]));
}

/// A logging `git` at `<out>/<dir>/git` that runs `prelude` after it appends `CALL <args>` and
/// its environment to `<out>/<dir with / as ->.log`; shown live, then its log cleared. Returns
/// the directory and the log.
pub(super) fn logging_git(fx: &Fixture, dir: &str, prelude: &str) -> (PathBuf, PathBuf) {
    let log = fx.out.path().join(format!("{}.log", dir.replace('/', "-")));
    let body = format!(
        "{{ printf 'CALL %s\\n' \"$*\"; env; }} >> '{}'\n{prelude}",
        log.display()
    );
    let wrapper = git_wrapper(fx, dir, &body);
    let control = Command::new(&wrapper).arg("version").output();
    assert!(
        log.exists(),
        "control: {} is not live: {control:?}",
        wrapper.display()
    );
    fs::remove_file(&log).expect("clear the log");
    (wrapper.parent().expect("dir").to_path_buf(), log)
}

/// The arguments of every `CALL` a logging `git` recorded in `log`.
pub(super) fn calls(log: &Path) -> Vec<String> {
    fs::read_to_string(log)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.strip_prefix("CALL "))
        .map(str::to_owned)
        .collect()
}

/// The refusal names `file`, no `git` from `log` ran, and the server saw nothing.
pub(super) fn refused_unspawned(
    result: &Result<u8, Error>,
    log: &Path,
    server: &super::http_remote::Server,
    file: &str,
) -> Result<(), String> {
    let calls = calls(log).len();
    let requests = server.requests().len();
    eprintln!("ROW   git calls={calls} requests={requests}");
    match result {
        Err(Error::Refused(text)) if text.contains(file) && calls == 0 && requests == 0 => Ok(()),
        other => Err(format!(
            "wanted a refusal naming {file} with 0 calls and 0 requests; got {other:?}, \
             {calls} calls, {requests} requests"
        )),
    }
}

/// Run from `cwd` with `ambient`, `without` removed from the minimal environment, and a clean
/// `PATH`: the row is served and the pushed commit is by `email`.
pub(super) fn serve_row(
    fx: &Fixture,
    name: &str,
    run: Run<'_>,
    email: &str,
) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..run
    }
    .go(fx);
    report(name, &result);
    let mut outcome = served_by(fx, &server, &result, email);
    if fx.marker().exists() {
        outcome = Err("the planted program ran".to_owned());
    }
    (name.to_owned(), outcome)
}

/// Run from `cwd` with a logging `git` on `PATH`; the refusal must name `named`, with no `git`
/// call and no request.
pub(super) fn refused_row(
    fx: &Fixture,
    name: &str,
    cwd: PathBuf,
    named: &str,
) -> (String, Result<(), String>) {
    let (bin, log) = logging_git(fx, "okbin", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    (
        name.to_owned(),
        refused_unspawned(&result, &log, &server, named),
    )
}

/// The common bare-clone layout: `proj/.bare` (a bare clone of the fixture), `proj/.git`
/// holding `gitdir: ./.bare`, and `proj/feat` a linked worktree on `feat/child`. Returns
/// `(proj, proj/feat)`. The bare clone holds no identity.
pub(super) fn bare_layout(fx: &Fixture) -> (PathBuf, PathBuf) {
    let proj = fx.out.path().join("proj");
    fs::create_dir_all(&proj).expect("proj");
    let (from, to) = (fx.path().display().to_string(), proj.join(".bare"));
    assert!(git(
        &proj,
        &["clone", "-q", "--bare", &from, &to.display().to_string()]
    ));
    fs::write(proj.join(".git"), "gitdir: ./.bare\n").expect("pointer");
    assert!(git(&proj, &["worktree", "add", "-q", "feat", "feat/child"]));
    let feat = proj.join("feat");
    (proj, feat)
}

/// An operator global config naming `email`, as the `GIT_CONFIG_GLOBAL` ambient variable.
pub(super) fn global_identity(fx: &Fixture, email: &str) -> (&'static str, String) {
    fx.global(&format!("[user]\n\tname = G\n\temail = {email}\n"))
}
