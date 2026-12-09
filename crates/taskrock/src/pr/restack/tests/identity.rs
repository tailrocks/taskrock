//! Round 9, decision 3: the committer of the restacked commits is the one Git would use in the
//! operator's repository (`git var GIT_COMMITTER_IDENT`), so `GIT_CONFIG_GLOBAL`,
//! `XDG_CONFIG_HOME`, `$HOME/.gitconfig` with `includeIf`, and an include the operator wrote
//! outside every work tree all apply (I1, I4). No identity is a refusal (I2), and a malformed
//! answer is a refusal, not a guess (I6). Each source is first shown live with plain Git.
#![cfg(unix)]

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use crate::error::Error;

use super::http_remote::{DERIVED, Mode, Run, Server, served_by};
use super::layouts::{calls, logging_git, path_of, report};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES, Proxy, SSH};
use super::real_git::{Repo, git};
use super::wrappers::{assert_rows, executable};

/// The repository's own `user.*` removed, so only the operator's other files can name one.
fn unset_identity(fx: &Fixture) {
    for key in ["user.name", "user.email"] {
        assert!(git(&fx.path(), &["config", "--unset", key]), "unset {key}");
    }
}

/// What plain Git prints for `GIT_COMMITTER_IDENT` in `cwd` with exactly `env`.
fn plain_ident(cwd: &Path, env: &[(&str, String)]) -> String {
    let mut command = Command::new("git");
    command
        .env_clear()
        .env("PATH", super::operator_git::absolute_path());
    command.env("GIT_CONFIG_NOSYSTEM", "1");
    for (name, value) in env {
        command.env(name, value);
    }
    let out = command
        .arg("-C")
        .arg(cwd)
        .args(["var", "GIT_COMMITTER_IDENT"])
        .output();
    String::from_utf8_lossy(&out.expect("git var").stdout)
        .trim()
        .to_owned()
}

/// One source: a name, the email its file names, and how to write it and the ambient it needs.
type Source = (&'static str, fn(&Fixture) -> Vec<(&'static str, String)>);

fn xdg(fx: &Fixture) -> Vec<(&'static str, String)> {
    let dir = fx.out.path().join("xdg/git");
    fs::create_dir_all(&dir).expect("xdg");
    fs::write(
        dir.join("config"),
        "[user]\n\tname = X\n\temail = s@example.com\n",
    )
    .expect("xdg");
    vec![(
        "XDG_CONFIG_HOME",
        fx.out.path().join("xdg").display().to_string(),
    )]
}

const SOURCES: [Source; 4] = [
    ("I1 GIT_CONFIG_GLOBAL", |fx| {
        vec![fx.global("[user]\n\tname = G\n\temail = s@example.com\n")]
    }),
    ("I1 XDG_CONFIG_HOME/git/config", xdg),
    ("I1 $HOME/.gitconfig includeIf gitdir", |fx| {
        let inc = fx.out.path().join("inc.gitconfig");
        fs::write(&inc, "[user]\n\tname = I\n\temail = s@example.com\n").expect("inc");
        let parent = fx.path().canonicalize().expect("canonical");
        let parent = parent.parent().expect("parent").display().to_string();
        let home = format!(
            "[includeIf \"gitdir:{parent}/\"]\n\tpath = {}\n",
            inc.display()
        );
        fs::write(fx.out.path().join(".gitconfig"), home).expect("home");
        Vec::new()
    }),
    ("I1 repo include.path outside the tree", |fx| {
        let file = fx.out.path().join("ident.gitconfig");
        fs::write(&file, "[user]\n\tname = R\n\temail = s@example.com\n").expect("ident");
        fx.config("include.path", &file.display().to_string());
        Vec::new()
    }),
];

#[test]
fn i1_the_identity_comes_from_the_operators_files() {
    let mut rows = Vec::new();
    for (name, setup) in SOURCES {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        unset_identity(&fx);
        let mut ambient = setup(&fx);
        // The row runs with no `GIT_CONFIG_GLOBAL=/dev/null` hiding the rest.
        let hidden = !ambient.iter().any(|(name, _)| *name == "GIT_CONFIG_GLOBAL");
        let mut env: Vec<(&str, String)> = vec![("HOME", fx.out.path().display().to_string())];
        env.extend(ambient.iter().map(|(name, value)| (*name, value.clone())));
        let shown = plain_ident(&fx.path(), &env);
        assert!(
            shown.contains("s@example.com"),
            "control {name}: plain Git prints {shown:?}"
        );
        let server = Server::start(fx.out.path(), Mode::Open);
        let without = if hidden {
            vec!["GIT_CONFIG_GLOBAL"]
        } else {
            Vec::new()
        };
        let result = Run {
            ambient: std::mem::take(&mut ambient),
            server: Some(&server),
            without,
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        rows.push((
            name.to_owned(),
            served_by(&fx, &server, &result, "s@example.com"),
        ));
    }
    // An includeIf for another directory applies nothing, and the repository's own `[user]`
    // beats the global one.
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let inc = fx.out.path().join("other.gitconfig");
    fs::write(&inc, "[user]\n\temail = other@example.com\n").expect("other");
    let global = fx.global(&format!(
        "[user]\n\tname = G\n\temail = g@example.com\n[includeIf \"gitdir:/nonexistent/\"]\n\tpath = {}\n",
        inc.display()
    ));
    unset_identity(&fx);
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![global.clone()],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I1 includeIf for another directory", &result);
    rows.push((
        "I1 includeIf for another directory applies nothing".to_owned(),
        served_by(&fx, &server, &result, "g@example.com"),
    ));
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let global = fx.global("[user]\n\tname = G\n\temail = g@example.com\n");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![global],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I1 repo user beats global", &result);
    rows.push((
        "I1 the repository's [user] beats the global one".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    ));
    assert_rows(rows);
}

/// I2: `user.useConfigOnly` and no identity anywhere is a refusal that names the identity.
#[test]
fn i2_no_identity_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    unset_identity(&fx);
    fx.config("user.useConfigOnly", "true");
    let shown = Command::new("git")
        .env_clear()
        .env("PATH", super::operator_git::absolute_path())
        .env("HOME", fx.out.path())
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .arg("-C")
        .arg(fx.path())
        .args(["var", "GIT_COMMITTER_IDENT"])
        .output()
        .expect("git var");
    assert!(
        !shown.status.success(),
        "control: plain Git finds an identity: {shown:?}"
    );
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I2 no identity", &result);
    let refused = match &result {
        Err(Error::Refused(text)) if text.to_lowercase().contains("identity") => Ok(()),
        other => Err(format!(
            "wanted a refusal naming the identity, got {other:?}"
        )),
    };
    let outcome = refused.and_then(|()| {
        (server.requests().is_empty() && fx.pushed() == fx.old)
            .then_some(())
            .ok_or_else(|| "something was sent or pushed".to_owned())
    });
    let twin = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    twin.config("user.useConfigOnly", "true");
    let server = Server::start(twin.out.path(), Mode::Open);
    let twin_result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&twin);
    assert_rows(vec![
        ("I2 no identity is refused".to_owned(), outcome),
        (
            "I2 twin with user.* is served".to_owned(),
            served_by(&twin, &server, &twin_result, COMMITTER),
        ),
    ]);
}

/// An executable `<out>/opbin/<name>` that appends `ran` to `<out>/<name>-ran` and fails; both paths.
fn recorder(fx: &Fixture, name: &str) -> (PathBuf, PathBuf) {
    let (program, ran) = (
        fx.out.path().join("opbin").join(name),
        fx.out.path().join(format!("{name}-ran")),
    );
    let body = format!("#!/bin/sh\nprintf ran >> '{}'\nexit 1\n", ran.display());
    executable(&program, &body);
    (program, ran)
}

/// I4: an include the operator wrote, naming a file outside every root, sets the identity and
/// nothing else: its proxy, credential helper and `core.sshCommand` are never used.
#[test]
fn i4_an_include_outside_every_root_sets_the_identity_only() {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let ((helper, leak), (ssh, ssh_ran)) = (recorder(&fx, "helper"), recorder(&fx, "ssh"));
    let file = fx.out.path().join("ident.gitconfig");
    let text = format!(
        "[user]\n\tname = Inc\n\temail = inc@example.com\n[http]\n\tproxy = {}\n\
         [credential]\n\thelper = {}\n[core]\n\tsshCommand = {}\n",
        proxy.url(),
        helper.display(),
        ssh.display()
    );
    fs::write(&file, text).expect("ident");
    unset_identity(&fx);
    fx.config("include.path", &file.display().to_string());
    let server = Server::start(fx.out.path(), Mode::Challenge);
    let env = [("HOME", fx.out.path().display().to_string())];
    let shown = plain_ident(&fx.path(), &env);
    assert!(
        shown.contains("inc@example.com"),
        "control: plain Git prints {shown:?}"
    );
    // Each carrier is live with plain Git: the proxy, the helper and the ssh command.
    let live = |args: &[&str]| {
        Command::new("git")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_TERMINAL_PROMPT", "0")
            .arg("-C")
            .arg(fx.path())
            .args(args)
            .output()
            .ok()
    };
    live(&["ls-remote", &server.url()]);
    assert!(proxy.hits() > 0, "control: the included proxy is not live");
    live(&["-c", "http.proxy=", "ls-remote", &server.url()]);
    assert!(leak.exists(), "control: the included helper is not live");
    live(&["ls-remote", "origin"]);
    assert!(
        ssh_ran.exists(),
        "control: the included sshCommand is not live"
    );
    for file in [&leak, &ssh_ran] {
        fs::remove_file(file).expect("clear");
    }
    let before = proxy.hits();
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I4 include outside every root", &result);
    let mut problems: Vec<String> = served_by(&fx, &server, &result, "inc@example.com")
        .err()
        .into_iter()
        .collect();
    for (what, seen) in [
        ("the included proxy was contacted", proxy.hits() > before),
        ("the included helper was asked", leak.exists()),
        ("the included sshCommand ran", ssh_ran.exists()),
        ("the planted program ran", fx.marker().exists()),
    ] {
        if seen {
            problems.push(what.to_owned());
        }
    }
    let outcome = if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join("; "))
    };
    assert_rows(vec![("I4".to_owned(), outcome)]);
}

/// I6: a name with non-ASCII characters and a plus address survive exactly; an answer that is
/// not an identity (or no answer) is a refusal that names the identity.
#[test]
fn i6_a_bad_ident_is_refused_and_a_unicode_one_survives() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.config("user.name", "Zoë O'Neil 3rd");
    fx.config("user.email", "z+x@example.com");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I6 unicode identity", &result);
    let got = Repo(fx.bare()).run(&["log", "-1", "--format=%cn|%ce", "refs/heads/feat/child"]);
    let got = got.map_or_else(|error| error, |out| out.text.trim().to_owned());
    let exact = (got == "Zoë O'Neil 3rd|z+x@example.com")
        .then_some(())
        .ok_or_else(|| format!("committer {got:?}"))
        .and_then(|()| served_by(&fx, &server, &result, "z+x@example.com"));
    let mut rows = vec![("I6 unicode and plus survive".to_owned(), exact)];
    for (name, prelude) in [
        ("I6 var prints garbage", "echo garbage; exit 0"),
        ("I6 var exits 1", "exit 1"),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let body = format!("case \" $* \" in *\" var GIT_COMMITTER_IDENT \"*) {prelude};; esac");
        let (bin, log) = logging_git(&fx, "okbin", &body);
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![("PATH", path_of(&[&bin]))],
            server: Some(&server),
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        let outcome = match &result {
            Err(Error::Refused(text))
                if text.to_lowercase().contains("identity")
                    && server.requests().is_empty()
                    && fx.pushed() == fx.old =>
            {
                Ok(())
            }
            other => Err(format!(
                "wanted a refusal naming the identity with nothing sent or pushed; got {other:?}, \
                 {} requests, {} calls",
                server.requests().len(),
                calls(&log).len()
            )),
        };
        rows.push((name.to_owned(), outcome));
    }
    assert_rows(rows);
}
