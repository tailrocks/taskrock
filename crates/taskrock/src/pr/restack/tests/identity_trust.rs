//! Round 13: the identity restack pushes as is one the operator's own configuration gives.
//! `git var GIT_COMMITTER_IDENT` is the answer, and it is checked against what trusted files
//! say (`identity::check`). A name or email that is not UTF-8 is refused, not rewritten.
#![cfg(unix)]

use std::{ffi::OsString, fs, path::Path, process::Command};

use super::super::identity::{Ident, check};
use super::http_remote::{DERIVED, Mode, Run, Server};
use super::identity_roots::refused_identity;
use super::layouts::{logging_git, path_of, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::wrappers::assert_rows;

/// I9: a name that is Latin-1, not UTF-8, in a file outside every root. Plain Git prints it as
/// raw bytes; restack once pushed `Zo\u{FFFD}`.
#[test]
fn i9_a_non_utf8_identity_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let file = fx.out.path().join("latin1.gitconfig");
    fs::write(&file, b"[user]\n\tname = Zo\xeb\n\temail = z@example.com\n").expect("latin1");
    fx.config("include.path", &file.display().to_string());
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I9 Latin-1 name", &result);
    assert_rows(vec![(
        "I9 Latin-1 name".to_owned(),
        refused_identity(&fx, &server, &result, "UTF-8"),
    )]);
}

/// `config --show-origin -z` records: each is `file:<path>\0<key>\n<value>\0`.
fn entries(rows: &[(&str, &str, &str)]) -> String {
    use std::fmt::Write as _;
    let mut text = String::new();
    for (file, key, value) in rows {
        write!(text, "file:{file}\0{key}\n{value}\0").expect("string");
    }
    text
}

fn ident(name: &str, email: &str) -> Ident {
    Ident::parse(&format!("{name} <{email}> 1700000000 +0000")).expect("ident")
}

fn env(pairs: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    pairs
        .iter()
        .map(|(n, v)| ((*n).into(), (*v).into()))
        .collect()
}

fn outside(file: &Path) -> bool {
    !file.starts_with("/tree")
}

/// I10: the identity Git reports must equal what the entries and the operator environment
/// give, with Git's precedence, and a mismatch names both.
#[test]
fn i10_the_reported_identity_must_equal_the_trusted_one() {
    let cfg = entries(&[
        ("/c", "user.name", "U"),
        ("/c", "user.email", "u@x"),
        ("/c", "committer.email", "c@x"),
        ("/g", "user.name", "Last"),
    ]);
    let rows: Vec<(&str, Result<(), String>, Option<&str>)> = vec![
        (
            "committer.email beats user.email, last user.name wins",
            check(&ident("Last", "c@x"), &cfg, &[], outside),
            None,
        ),
        (
            "user.email used in place of committer.email",
            check(&ident("Last", "u@x"), &cfg, &[], outside),
            Some("c@x"),
        ),
        (
            "an unknown name source",
            check(&ident("Other", "c@x"), &cfg, &[], outside),
            Some("Last"),
        ),
        (
            "GIT_COMMITTER_EMAIL beats the files",
            check(
                &ident("Last", "e@x"),
                &cfg,
                &env(&[("GIT_COMMITTER_EMAIL", "e@x")]),
                outside,
            ),
            None,
        ),
        (
            "EMAIL is the last resort",
            check(
                &ident("N", "m@x"),
                &entries(&[("/c", "user.name", "N")]),
                &env(&[("EMAIL", "m@x")]),
                outside,
            ),
            None,
        ),
        (
            "blanks and punctuation Git strips",
            check(
                &ident("Bob", "b@x"),
                &entries(&[("/c", "user.name", " ;Bob, "), ("/c", "user.email", "b@x")]),
                &[],
                outside,
            ),
            None,
        ),
        (
            "a trailing dot Git keeps",
            check(
                &ident("Jo Jr.", "j@x"),
                &entries(&[("/c", "user.name", "Jo Jr."), ("/c", "user.email", "j@x")]),
                &[],
                outside,
            ),
            None,
        ),
        (
            "nothing given leaves the defaults to Git",
            check(&ident("Anyone", "a@x"), "", &[], outside),
            None,
        ),
    ];
    let rows = rows
        .into_iter()
        .map(|(name, got, names)| {
            let outcome = match (got, names) {
                (Ok(()), None) => Ok(()),
                (Err(text), Some(part)) if text.contains(part) && text.contains("identity") => {
                    Ok(())
                }
                (other, _) => Err(format!("got {other:?}")),
            };
            (format!("I10 {name}"), outcome)
        })
        .collect();
    assert_rows(rows);
}

/// I11: an entry held by a file the operator does not control, or by no file, is refused
/// whatever it says, so an include chain cannot launder an identity.
#[test]
fn i11_an_entry_from_an_untrusted_file_is_refused() {
    let ok = ident("N", "n@x");
    let rows = [
        (
            "an include directive held by a tree file",
            entries(&[("/tree/t.gitconfig", "include.path", "/out/x")]),
            "/tree/t.gitconfig",
        ),
        (
            "an identity key held by a tree file",
            entries(&[("/tree/t.gitconfig", "committer.email", "n@x")]),
            "/tree/t.gitconfig",
        ),
        (
            "an entry that comes from the command line",
            "command line:\0user.name\nN\0".to_owned(),
            "command line:",
        ),
    ]
    .into_iter()
    .map(|(name, cfg, named)| {
        let outcome = match check(&ok, &cfg, &[], outside) {
            Err(text) if text.contains(named) && text.contains("identity") => Ok(()),
            other => Err(format!("got {other:?}")),
        };
        (format!("I11 {name}"), outcome)
    })
    .collect();
    assert_rows(rows);
}

/// I12: a `config` query that fails is a refusal that names the identity, not "no entries".
/// Plain `git var` still answers here, so only the exit status shows the failure.
#[test]
fn i12_a_failing_identity_config_query_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let body = "case \" $* \" in *\" config --show-origin \"*) exit 128;; esac";
    let (bin, _log) = logging_git(&fx, "okbin", body);
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I12 config exits 128", &result);
    assert_rows(vec![(
        "I12 config exits 128".to_owned(),
        refused_identity(&fx, &server, &result, "identity"),
    )]);
}

/// I13: no identity entry at all is not a failure (`git config --get-regexp` exits 1): an
/// identity from `GIT_COMMITTER_*` alone is served.
#[test]
fn i13_an_identity_from_the_environment_alone_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    for key in ["user.name", "user.email"] {
        assert!(git(&fx.path(), &["config", "--unset", key]), "unset {key}");
    }
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![
            ("GIT_COMMITTER_NAME", "Env Person".to_owned()),
            ("GIT_COMMITTER_EMAIL", "env@example.com".to_owned()),
        ],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I13 identity from the environment", &result);
    assert_rows(vec![(
        "I13 identity from the environment".to_owned(),
        super::http_remote::served_by(&fx, &server, &result, "env@example.com"),
    )]);
}

/// I14: `check` agrees with real `git var GIT_COMMITTER_IDENT` on which characters Git strips
/// from the ends of a name and an email, for every ASCII character. Git prints what it keeps, and
/// `check` must accept exactly that for the same `GIT_COMMITTER_*` values.
#[test]
fn i14_check_agrees_with_git_on_the_characters_it_strips() {
    let home = crate::scratch::Scratch::new("identity-parity").expect("scratch");
    let mut rows = Vec::new();
    for code in 1_u8..=126 {
        let c = char::from(code);
        let (name, email) = (format!("{c}Jo Jr{c}"), format!("{c}j@x{c}"));
        let out = Command::new("git")
            .env_clear()
            .env("PATH", super::operator_git::absolute_path())
            .env("HOME", home.path())
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_COMMITTER_NAME", &name)
            .env("GIT_COMMITTER_EMAIL", &email)
            .current_dir(home.path())
            .args(["var", "GIT_COMMITTER_IDENT"])
            .output()
            .expect("git var");
        let printed = String::from_utf8_lossy(&out.stdout).into_owned();
        let Some(shown) = out
            .status
            .success()
            .then(|| Ident::parse(&printed))
            .flatten()
        else {
            continue;
        };
        let env = [
            ("GIT_COMMITTER_NAME", name.as_str()),
            ("GIT_COMMITTER_EMAIL", email.as_str()),
        ]
        .map(|(n, v)| (OsString::from(n), OsString::from(v)));
        rows.push((
            format!("I14 {code:#04x} around the name and email, Git printed {printed:?}"),
            check(&shown, "", &env, |_| true),
        ));
    }
    assert!(
        rows.len() > 80,
        "git answered for only {} characters",
        rows.len()
    );
    assert_rows(rows);
}
