//! Round 13: the identity restack pushes as is one the operator's own configuration gives.
//! `git var GIT_COMMITTER_IDENT` is the answer, and it is checked against what trusted files
//! say (`identity::check`). A name or email that is not UTF-8 is refused, not rewritten.
#![cfg(unix)]

use std::fs;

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
