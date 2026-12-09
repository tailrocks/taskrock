//! Round 13 and 15: the identity restack pushes as is the one `git var GIT_COMMITTER_IDENT`
//! prints, and the proof is where each entry that could change it comes from
//! (`identity::check`, origin only). A name or email that is not UTF-8 is refused, not rewritten.
#![cfg(unix)]

use std::{fs, path::Path, process::Command};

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
fn entries(rows: &[(&str, &str, &str)]) -> Vec<u8> {
    use std::fmt::Write as _;
    let mut text = String::new();
    for (file, key, value) in rows {
        write!(text, "file:{file}\0{key}\n{value}\0").expect("string");
    }
    text.into_bytes()
}

fn outside(file: &Path) -> bool {
    !file.starts_with("/tree")
}

/// I10: the origin is the only authority. Whatever a trusted file holds is let through, however
/// odd (empty, dotted, padded, from any key): Git's own rules decide what it means.
#[test]
fn i10_a_trusted_origin_is_enough() {
    let rows = [
        (
            "empty committer values",
            entries(&[("/c", "committer.email", ""), ("/c", "committer.name", "")]),
        ),
        (
            "padding and punctuation",
            entries(&[
                ("/c", "user.name", " ;Bob, "),
                ("/c", "user.email", "<b@x>"),
            ]),
        ),
        (
            "dots",
            entries(&[("/c", "user.name", ".Jo Jr."), ("/c", "user.email", "j@x.")]),
        ),
        ("nothing at all", Vec::new()),
        (
            "a non-UTF-8 value",
            b"file:/c\0user.name\nZo\xeb\0".to_vec(),
        ),
        (
            "a non-UTF-8 path outside the tree",
            b"file:/out/caf\xe9.cfg\0include.path\n/x\0".to_vec(),
        ),
    ]
    .into_iter()
    .map(|(name, cfg)| (format!("I10 {name}"), check(&cfg, outside)))
    .collect();
    assert_rows(rows);
}

/// I11: an entry held by a file the operator does not control, or by no file, is refused
/// whatever it says, so an include chain cannot launder an identity.
#[test]
fn i11_an_entry_from_an_untrusted_file_is_refused() {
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
            b"command line:\0user.name\nN\0".to_vec(),
            "command line:",
        ),
        (
            "a non-UTF-8 path inside the tree",
            b"file:/tree/caf\xe9.cfg\0include.path\n/x\0".to_vec(),
            "caf",
        ),
    ]
    .into_iter()
    .map(|(name, cfg, named)| {
        let outcome = match check(&cfg, outside) {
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

/// I14: every identity `git var GIT_COMMITTER_IDENT` prints is one restack serves: for 600
/// names and emails, with every ASCII character at the ends and inside, whatever Git release is
/// installed (2.41 strips dots, later releases keep them), [`Ident::parse`] takes what Git
/// printed.
#[test]
fn i14_every_identity_git_prints_is_parsed() {
    let home = crate::scratch::Scratch::new("identity-parity").expect("scratch");
    let mut rows = Vec::new();
    for code in 1_u8..=126 {
        let c = char::from(code);
        let shapes = [
            (format!("{c}Jo Jr{c}"), format!("{c}j@x{c}")),
            (format!("Jo{c}Jr"), format!("j{c}j@x.org")),
            (format!("{c}"), format!("n@x{c}")),
            (format!("J {c}"), format!("{c}n@x")),
            (format!("Jo Jr.{c}"), format!("j@x.org{c}")),
        ];
        for (name, email) in shapes {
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
            if !out.status.success() {
                continue;
            }
            let printed = String::from_utf8_lossy(&out.stdout).into_owned();
            let row = format!("I14 {code:#04x} {name:?} <{email:?}> printed {printed:?}");
            let outcome = Ident::parse(&printed)
                .map(|_| ())
                .ok_or("not parsed".to_owned());
            rows.push((row, outcome));
        }
    }
    assert!(
        rows.len() > 300,
        "git answered for only {} names",
        rows.len()
    );
    assert_rows(rows);
}

/// I24: an identity needs a name and an email, whatever else it holds; a line that is not
/// `Name <email> <time> <zone>` is not one.
#[test]
fn i24_an_identity_needs_a_name_and_an_email() {
    let rows = [
        ("a full identity", "N <n@x> 1700000000 +0000\n", true),
        ("no name", " <n@x> 1700000000 +0000\n", false),
        ("no email", "N <> 1700000000 +0000\n", false),
        ("no angle brackets", "N n@x 1700000000 +0000\n", false),
        ("two lines", "N <n@x> 1 +0000\nM <m@x> 1 +0000\n", false),
    ]
    .into_iter()
    .map(|(name, text, ok)| {
        let outcome = match (Ident::parse(text), ok) {
            (Some(_), true) | (None, false) => Ok(()),
            (got, _) => Err(format!("got {got:?}")),
        };
        (format!("I24 {name}"), outcome)
    })
    .collect();
    assert_rows(rows);
}
