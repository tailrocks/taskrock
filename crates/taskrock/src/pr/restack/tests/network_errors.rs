//! Round 8, decision 6 (security review 7, info): a failed fetch or push keeps Git's standard
//! error in the refusal, and the token, its header and its base64 never appear there.
#![cfg(unix)]

use crate::error::Error;

use super::http_remote::{BASIC, DERIVED, Mode, Run, Server, TOKEN};
use super::layouts::{git_wrapper, path_of, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::wrappers::assert_rows;

/// A `git` on `PATH` that, for `command`, prints the token and its header to standard error and
/// fails.
fn probe(fx: &Fixture, command: &str) -> (&'static str, String) {
    let body = format!(
        "case \" $* \" in *\" {command} \"*) printf 'PROBE-STDERR token=%s header=%s\\n' \
         '{TOKEN}' \"$GIT_CONFIG_VALUE_0\" >&2; exit 128;; esac"
    );
    let wrapper = git_wrapper(fx, &format!("{command}git"), &body);
    ("PATH", path_of(&[wrapper.parent().expect("dir")]))
}

/// Refused with a text holding every one of `parts`, and no form of the token.
fn kept(result: &Result<u8, Error>, parts: &[&str], secret: &str) -> Result<(), String> {
    let base64 = BASIC.trim_start_matches("Basic ");
    match result {
        Err(Error::Refused(text))
            if parts.iter().all(|part| text.contains(part))
                && !text.contains(secret)
                && !text.contains(base64)
                && !text.contains("x-access-token") =>
        {
            Ok(())
        }
        other => Err(format!("wanted {parts:?} without the token, got {other:?}")),
    }
}

fn probe_row(name: &str, command: &str, parts: &[&str]) -> (String, Result<(), String>) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![probe(&fx, command)],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report(name, &result);
    (name.to_owned(), kept(&result, parts, TOKEN))
}

#[test]
fn e1_e2_git_stderr_is_kept_and_the_token_is_not() {
    assert_rows(vec![
        probe_row(
            "E1 fetch prints the token",
            "fetch",
            &["fetch failed", "PROBE-STDERR"],
        ),
        probe_row(
            "E2 push prints the token",
            "push",
            &["push failed", "PROBE-STDERR"],
        ),
    ]);
}

/// E3: the server answers 401 to another token; Git's own line is kept.
#[test]
fn e3_a_401_keeps_gits_own_line() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let server = Server::start(fx.out.path(), Mode::Challenge);
    let other = "gho_other0token";
    let result = Run {
        server: Some(&server),
        token: other,
        ..Run::default()
    }
    .go(&fx);
    report("E3 401", &result);
    assert_rows(vec![(
        "E3 401".to_owned(),
        kept(&result, &["fetch failed", "fatal:"], other),
    )]);
}
