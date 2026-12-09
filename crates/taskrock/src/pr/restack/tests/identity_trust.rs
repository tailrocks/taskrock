//! Round 13: the identity restack pushes as is one the operator's own configuration gives.
//! `git var GIT_COMMITTER_IDENT` is the answer, and it is checked against what trusted files
//! say (`identity::check`). A name or email that is not UTF-8 is refused, not rewritten.
#![cfg(unix)]

use std::{ffi::OsString, fs, path::Path};

use super::super::identity::{Ident, check};
use super::http_remote::{DERIVED, Mode, Run, Server};
use super::identity_roots::refused_identity;
use super::layouts::report;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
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
            "blanks and dots Git strips",
            check(
                &ident("Bob", "b@x"),
                &entries(&[("/c", "user.name", " Bob. "), ("/c", "user.email", "b@x")]),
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
