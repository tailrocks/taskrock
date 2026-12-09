//! Shared by the round-5 tests: operator programs outside the work tree that log what ran, a
//! way to make the pull request track more files, and the outcome checks.
#![cfg(unix)]

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use crate::error::Error;

use super::operator_git::{COMMITTER, Fixture, commit, rev};
use super::real_git::{Repo, git, isolated};

impl Fixture {
    /// The bare origin still holds the head the pull request had before the run.
    pub(super) fn assert_not_pushed(&self) {
        assert_eq!(self.pushed(), self.old, "the run pushed");
    }

    /// The origin holds a restacked head that `email` committed.
    pub(super) fn assert_pushed_by(&self, email: &str) {
        let outcome = pushed_by(self, email);
        assert!(outcome.is_ok(), "{outcome:?}");
    }

    /// The program never ran and no rebase was left running. The run may push or be refused, and
    /// a refused run pushed nothing. For keys the restack no longer reads at all.
    pub(super) fn assert_never_ran(&self, result: &Result<u8, Error>) {
        assert!(
            !self.marker().exists(),
            "the tracked program ran: {result:?}"
        );
        if result.is_err() {
            self.assert_untouched();
            self.assert_not_pushed();
        }
    }

    /// The head of `feat/child` on the bare origin.
    pub(super) fn pushed(&self) -> String {
        let out = Repo(self.bare()).run(&["rev-parse", "refs/heads/feat/child"]);
        out.expect("pushed ref").text.trim().to_owned()
    }

    /// What the logging ssh wrapper saw: one transported command per line.
    pub(super) fn ssh_log(&self) -> String {
        fs::read_to_string(self.out.path().join("ssh.log")).unwrap_or_default()
    }

    /// Make the pull request track `files` (all executable) in one more commit, and publish it.
    pub(super) fn track(&mut self, files: &[(&str, &str)]) {
        let root = self.path();
        for (name, text) in files {
            executable(&root.join(name), text);
        }
        let names: Vec<&str> = files.iter().map(|(name, _)| *name).collect();
        commit(&root, &names, "more tracked files");
        self.old = rev(&root);
        let bare = self.bare().display().to_string();
        assert!(git(
            &root,
            &["push", "-q", "-f", &bare, "feat/child:feat/child"]
        ));
    }

    /// Test review A14: plain Git in the operator's repository runs the planted program, so the
    /// plant is live. The marker is then cleared for the restack run.
    pub(super) fn assert_plant_runs(&self, args: &[&str]) {
        let ran = isolated().arg("-C").arg(self.path()).args(args).output();
        assert!(
            self.marker().exists(),
            "control: git {args:?} ran nothing: {ran:?}"
        );
        fs::remove_file(self.marker()).expect("clear the marker");
    }

    /// A tracked script that writes the marker, for a config value or variable to point at.
    pub(super) fn tracked_prog(&self) -> String {
        self.path().join("prog").display().to_string()
    }
}

pub(super) fn executable(path: &Path, body: &str) {
    fs::create_dir_all(path.parent().expect("parent")).expect("directory");
    fs::write(path, body).expect("write");
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).expect("chmod");
}

/// An ssh at `<out>/<dir>/<name>` that runs `prelude`, logs the transported command to
/// `<out>/ssh.log` and serves it from the bare origin.
pub(super) fn logging_ssh(
    fx: &Fixture,
    dir: &str,
    name: &str,
    shebang: &str,
    prelude: &str,
) -> PathBuf {
    let wrapper = fx.out.path().join(dir).join(name);
    let body = format!(
        "{shebang}\n{prelude}\nfor last; do :; done\nprintf '%s\\n' \"$last\" >> '{log}'\n\
         case \"$last\" in\n git-upload-pack*) exec git upload-pack '{bare}';;\n \
         git-receive-pack*) exec git receive-pack '{bare}';;\nesac\nexit 1\n",
        log = fx.out.path().join("ssh.log").display(),
        bare = fx.bare().display()
    );
    executable(&wrapper, &body);
    wrapper
}

/// The operator's global config naming `ssh` (a program value, words allowed).
pub(super) fn ssh_config(fx: &Fixture, ssh: &str) -> (&'static str, String) {
    fx.global(&format!(
        "[core]\n\tsshCommand = {ssh}\n[ssh]\n\tvariant = simple\n"
    ))
}

/// The operator setup every round-5 row starts from: a logging ssh outside the tree.
pub(super) fn served(fx: &Fixture) -> Vec<(&'static str, String)> {
    let ssh = logging_ssh(fx, "bin", "ssh-wrap", "#!/bin/sh", "");
    vec![ssh_config(fx, &ssh.display().to_string())]
}

/// The run pushed a restacked head that the fixture's committer committed through the logging
/// ssh, and no tracked program ran.
pub(super) fn check_served(fx: &Fixture, result: &Result<u8, Error>) -> Result<(), String> {
    check_served_as(fx, result, COMMITTER)
}

/// `check_served`, with the head committed by `email`.
pub(super) fn check_served_as(
    fx: &Fixture,
    result: &Result<u8, Error>,
    email: &str,
) -> Result<(), String> {
    let ran = fx.marker().exists();
    let log = fx.ssh_log();
    let committer = pushed_by(fx, email);
    let pushed = log.contains("git-receive-pack");
    if matches!(result, Ok(0)) && !ran && pushed && committer.is_ok() {
        Ok(())
    } else {
        Err(format!(
            "result={result:?} tracked_ran={ran} committer={committer:?} ssh.log={log:?}"
        ))
    }
}

/// The origin holds a restacked head (not the one the pull request had) that `email` committed.
pub(super) fn pushed_by(fx: &Fixture, email: &str) -> Result<(), String> {
    if fx.pushed() == fx.old {
        return Err("the branch was not restacked".to_owned());
    }
    let got = Repo(fx.bare()).run(&["log", "-1", "--format=%ce", "refs/heads/feat/child"]);
    let got = got.map_or_else(|_| String::new(), |out| out.text);
    (got.trim() == email)
        .then_some(())
        .ok_or_else(|| format!("committer {:?}, not {email:?}", got.trim()))
}

/// Fail with every row that `check` rejected, so the red log names each row.
pub(super) fn assert_rows(rows: Vec<(String, Result<(), String>)>) {
    let failing: Vec<String> = rows
        .into_iter()
        .filter_map(|(row, outcome)| outcome.err().map(|why| format!("{row}: {why}")))
        .collect();
    assert!(failing.is_empty(), "failing rows:\n{}", failing.join("\n"));
}
