//! Round 6, decision 3: a forwarded command (`core.sshCommand`, `GIT_SSH_COMMAND`, a `!`
//! credential helper) is plain words from `[A-Za-z0-9_./:@=,+-]`, and every word holding `/`,
//! the part after an `=` included, is checked against the roots. Anything else is refused with
//! a hint to use a wrapper outside the work tree. Interrogate 3, security review 5 finding 2.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink, path::PathBuf, process::Command};

use super::layouts::{refused_unrun, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path};
use super::real_git::git;
use super::wrappers::{assert_rows, check_served, executable, logging_ssh};

/// Where a command value is set.
#[derive(Clone, Copy, Debug)]
enum Carrier {
    RepoSsh,
    GlobalSsh,
    EnvSsh,
    RepoHelper,
    GlobalHelper,
}

/// Every character a word may not hold, each once.
const BANNED: [char; 27] = [
    '\'', '"', '~', '$', '\\', '`', ';', '|', '&', '<', '>', '(', ')', '\t', 'é', '*', '?', '[',
    ']', '{', '}', '#', '%', '^', '!', '\n', '\r',
];

const HINT: &str = "outside the work tree";

/// One fixture per carrier: a logging ssh, a logging helper, and `<out>/alias`, a link to the
/// work tree that does not spell the root.
struct Table {
    fx: Fixture,
    ssh: String,
    helper: String,
    alias: String,
}

impl Table {
    fn new() -> Self {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
        let helper = fx.out.path().join("bin/helper");
        executable(&helper, "#!/bin/sh\nexit 0\n");
        let alias = fx.out.path().join("alias");
        symlink(fx.path(), &alias).expect("alias");
        Self {
            ssh: ssh.display().to_string(),
            helper: helper.display().to_string(),
            alias: alias.display().to_string(),
            fx,
        }
    }

    fn global(&self) -> PathBuf {
        self.fx.out.path().join("gitconfig")
    }

    /// Store `value` in `carrier` and return the operator environment. `None` when Git cannot
    /// store the value as given (the row cannot exist in that place).
    fn carry(&self, carrier: Carrier, value: &str) -> Option<Vec<(&'static str, String)>> {
        let (repo, global) = (self.fx.path(), self.global());
        for key in ["core.sshCommand", "credential.helper"] {
            git(&repo, &["config", "--unset-all", key]);
        }
        fs::write(&global, "[ssh]\n\tvariant = simple\n").expect("global");
        let file = ["--file", global.to_str().expect("utf8")];
        let set = |place: &[&str], key: &str, value: &str| {
            let cwd = repo.clone();
            let mut args = vec!["config"];
            args.extend_from_slice(place);
            args.extend_from_slice(&["--add", key, value]);
            let mut read = vec!["config"];
            read.extend_from_slice(place);
            read.extend_from_slice(&["--null", "--get-all", key]);
            let stored = git(&cwd, &args)
                && super::real_git::Repo(cwd)
                    .run(&read)
                    .is_ok_and(|out| out.text.split('\0').any(|stored| stored == value));
            stored.then_some(())
        };
        let mut env = vec![("GIT_CONFIG_GLOBAL", global.display().to_string())];
        match carrier {
            Carrier::RepoSsh => set(&[], "core.sshCommand", value)?,
            Carrier::GlobalSsh => set(&file, "core.sshCommand", value)?,
            Carrier::EnvSsh => env.push(("GIT_SSH_COMMAND", value.to_owned())),
            Carrier::RepoHelper => {
                set(&file, "core.sshCommand", &self.ssh)?;
                set(&[], "credential.helper", value)?;
            }
            Carrier::GlobalHelper => {
                set(&file, "core.sshCommand", &self.ssh)?;
                set(&file, "credential.helper", value)?;
            }
        }
        Some(env)
    }

    /// The command value of a row: an ssh command, or a `!` helper.
    fn command(&self, carrier: Carrier, words: &str) -> String {
        match carrier {
            Carrier::RepoHelper | Carrier::GlobalHelper => format!("!{} {words}", self.helper),
            _ => format!("{} {words}", self.ssh),
        }
    }

    /// Run one row; `parts` empty means the row must be served.
    fn row(
        &self,
        row: &str,
        carrier: Carrier,
        value: &str,
        parts: &[&str],
    ) -> (String, Result<(), String>) {
        let name = format!("{carrier:?} {row}: {value:?}");
        let Some(env) = self.carry(carrier, value) else {
            eprintln!("ROW {name}: Git cannot store this value; skipped");
            return (name, Ok(()));
        };
        let result = self.fx.run(&env, false);
        report(&name, &result);
        let outcome = if parts.is_empty() {
            check_served(&self.fx, &result)
        } else {
            refused_unrun(&self.fx, &result, parts)
        };
        self.fx.reset_origin();
        fs::remove_file(self.fx.out.path().join("ssh.log")).ok();
        (name, outcome)
    }

    /// Git's own spawn of `value`: the shell runs it with the host and the remote command.
    /// The marker proves the plant runs; it is cleared.
    fn assert_fires(&self, value: &str) {
        let ran = Command::new("/bin/sh")
            .arg("-c")
            .arg(format!("{value} \"$@\""))
            .args(["sh", "git@github.com", "git-upload-pack 'o/r'"])
            .env_clear()
            .env("PATH", absolute_path())
            .env("HOME", self.fx.out.path())
            .current_dir(self.fx.out.path())
            .output();
        assert!(
            self.fx.marker().exists(),
            "control: {value} ran nothing: {ran:?}"
        );
        fs::remove_file(self.fx.marker()).expect("clear");
    }
}

fn real_ssh() -> String {
    std::env::split_paths(&absolute_path())
        .map(|dir| dir.join("ssh"))
        .find(|candidate| candidate.is_file())
        .expect("an ssh on PATH")
        .display()
        .to_string()
}

/// Every banned character in one word, the twin of the carrier, and the path rows.
fn table(carrier: Carrier) {
    let t = Table::new();
    let mut rows = Vec::new();
    for c in BANNED {
        let words = format!("-oX=a{c}b{c}c");
        let value = t.command(carrier, &words);
        let reason = format!("uses {c:?}");
        rows.push(t.row(&format!("{c:?}"), carrier, &value, &[&reason, HINT]));
    }
    let tails = [
        ("-o tail", format!("-oProxyCommand={}/prog", t.alias)),
        ("-o word tail", format!("-o ProxyCommand={}/prog", t.alias)),
        ("-F word", format!("-F {}/prog", t.alias)),
        ("-i word", format!("-i {}/prog", t.alias)),
    ];
    for (row, words) in tails {
        let value = t.command(carrier, &words);
        rows.push(t.row(row, carrier, &value, &["inside the work tree"]));
    }
    let relative = match carrier {
        Carrier::RepoHelper | Carrier::GlobalHelper => "!./prog".to_owned(),
        _ => "./prog".to_owned(),
    };
    rows.push(t.row(
        "relative program",
        carrier,
        &relative,
        &["./prog is a relative path"],
    ));
    let out = t.fx.out.path().display().to_string();
    let twin = match carrier {
        Carrier::RepoSsh => format!(
            "{} -o BatchMode=yes -o ConnectTimeout=5 -i {out}/key",
            t.ssh
        ),
        Carrier::GlobalSsh => format!("{} -F {out}/cfg", t.ssh),
        Carrier::EnvSsh => format!("{} -oUser=git", t.ssh),
        Carrier::RepoHelper => format!("!{} --flag=x,y+z", t.helper),
        Carrier::GlobalHelper => "cache --timeout=3600".to_owned(),
    };
    rows.push(t.row("accepted twin", carrier, &twin, &[]));
    assert_rows(rows);
}

#[test]
fn repository_ssh_command_takes_plain_words_only() {
    table(Carrier::RepoSsh);
}

#[test]
fn global_ssh_command_takes_plain_words_only() {
    table(Carrier::GlobalSsh);
}

#[test]
fn environment_ssh_command_takes_plain_words_only() {
    table(Carrier::EnvSsh);
}

#[test]
fn repository_bang_helper_takes_plain_words_only() {
    table(Carrier::RepoHelper);
}

#[test]
fn global_bang_helper_takes_plain_words_only() {
    table(Carrier::GlobalHelper);
}

// The reproduced attacks: each ran the tracked program at 4d7f38b.

#[test]
fn quoted_words_that_ran_a_tracked_program_are_refused() {
    let t = Table::new();
    symlink(t.fx.path(), t.fx.out.path().join("w")).expect("~/w");
    let ssh = real_ssh();
    let attacks = [
        (
            "interrogate 3: quoted ~",
            format!("{ssh} -F /dev/null -o BatchMode=yes -o 'ProxyCommand ~/w/prog'"),
            '\'',
        ),
        (
            "QUOTE-3",
            format!(
                "{ssh} -F /dev/null -o BatchMode=yes -o \"ProxyCommand=/bin/sh {}/prog\"",
                t.alias
            ),
            '"',
        ),
        (
            "QUOTE-4",
            format!("/bin/sh -c \"exec {}/prog\"", t.alias),
            '"',
        ),
    ];
    let mut rows = Vec::new();
    for (row, value, c) in attacks {
        t.assert_fires(&value);
        let reason = format!("uses {c:?}");
        for carrier in [Carrier::RepoSsh, Carrier::GlobalSsh, Carrier::EnvSsh] {
            rows.push(t.row(row, carrier, &value, &[&reason, HINT]));
        }
    }
    assert_rows(rows);
}
