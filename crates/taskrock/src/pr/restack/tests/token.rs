//! Round 7, premise 1 and 4: the token reaches only the derived HTTPS remote, as a header scoped
//! to it; no Git child sees a `gh` variable; the remote is derived, never read from `origin`.
#![cfg(unix)]

use std::fs;

use crate::error::Error;

use super::super::{Remote, Token};

use super::http_remote::{BASIC, DERIVED, Mode, Run, Server, TOKEN, served_by};
use super::layouts::{git_wrapper, path_of, report};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::wrappers::assert_rows;

#[test]
fn t1_every_request_carries_the_token() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let server = Server::start(fx.out.path(), Mode::Challenge);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("T1 challenge server", &result);
    eprintln!("ROW   requests={:?}", server.requests());
    assert_rows(vec![(
        "T1".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    )]);
}

/// The calls a logging `git` recorded: each its arguments and environment.
fn calls(log: &str) -> Vec<(String, String)> {
    log.split("CALL ")
        .filter(|call| !call.is_empty())
        .map(|call| {
            let (args, env) = call.split_once('\n').unwrap_or((call, ""));
            (args.to_owned(), env.to_owned())
        })
        .collect()
}

#[test]
fn t2_no_git_child_sees_a_gh_variable_and_queries_see_no_token() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let log = fx.out.path().join("git.log");
    let prelude = format!(
        "{{ printf 'CALL %s\\n' \"$*\"; env; }} >> '{}'",
        log.display()
    );
    let wrapper = git_wrapper(&fx, "wbin", &prelude);
    let control = std::process::Command::new(&wrapper).arg("version").output();
    assert!(
        log.exists(),
        "control: the logging git is not live: {control:?}"
    );
    fs::remove_file(&log).expect("clear the log");
    let server = Server::start(fx.out.path(), Mode::Open);
    let path = path_of(&[wrapper.parent().expect("dir")]);
    let ambient = vec![("PATH", path), ("GITHUB_TOKEN", TOKEN.to_owned())];
    let result = Run {
        ambient,
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("T2 logging git", &result);
    let recorded = calls(&fs::read_to_string(&log).unwrap_or_default());
    let mut problems: Vec<String> = served_by(&fx, &server, &result, COMMITTER)
        .err()
        .into_iter()
        .collect();
    if recorded.is_empty() {
        problems.push("the logging git recorded no call".to_owned());
    }
    // The identity reads (round 9) are queries too: they must have run, and without a token.
    for needed in ["var GIT_COMMITTER_IDENT", "config --show-origin"] {
        if !recorded.iter().any(|(args, _)| args.contains(needed)) {
            problems.push(format!("no git call ran `{needed}`"));
        }
    }
    let secret = BASIC.trim_start_matches("Basic ");
    for (args, env) in &recorded {
        if env.contains("GH_TOKEN=") || env.contains("GITHUB_TOKEN=") {
            problems.push(format!("git {args} saw a gh variable"));
        }
        let network = args
            .split_whitespace()
            .any(|word| word == "fetch" || word == "push");
        if !network && (env.contains(TOKEN) || env.contains(secret) || args.contains(TOKEN)) {
            problems.push(format!("git {args} saw the token"));
        }
    }
    eprintln!("ROW   calls={} -> {problems:?}", recorded.len());
    assert_rows(vec![(
        "T2".to_owned(),
        if problems.is_empty() {
            Ok(())
        } else {
            Err(problems.join("; "))
        },
    )]);
}

#[test]
fn t3_a_token_that_is_not_one_is_refused_before_the_network() {
    let mut rows = Vec::new();
    for (name, token) in [
        ("T3 newline", "tok\nen"),
        ("T3 empty", ""),
        ("T3 space", "tok en"),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            server: Some(&server),
            token,
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        let refused =
            matches!(&result, Err(Error::Refused(text)) if text.contains("gh auth token"));
        let outcome = if refused && server.requests().is_empty() && fx.pushed() == fx.old {
            Ok(())
        } else {
            Err(format!(
                "result={result:?} requests={:?}",
                server.requests()
            ))
        };
        rows.push((name.to_owned(), outcome));
    }
    assert_rows(rows);
}

#[test]
fn t4_origin_and_push_urls_are_never_read() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, "git@evil.example:x/y.git");
    fx.config("remote.origin.pushurl", "https://evil.example/x/y.git");
    assert!(super::real_git::git(
        &fx.path(),
        &[
            "config",
            "--add",
            "remote.origin.pushurl",
            "ssh://git@github.com/o/other.git"
        ]
    ));
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("T4 foreign origin and push URLs", &result);
    assert_rows(vec![(
        "T4".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    )]);
}

#[test]
fn t5_a_redirect_is_not_followed_and_no_other_host_gets_the_token() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let other = Server::start(fx.out.path(), Mode::Open);
    let redirect = Server::start(fx.out.path(), Mode::Redirect(other.url()));
    let result = Run {
        server: Some(&redirect),
        ..Run::default()
    }
    .go(&fx);
    report("T5 302 to a second server", &result);
    let seen = other.requests();
    eprintln!("ROW   redirect={:?} other={seen:?}", redirect.requests());
    let refused =
        matches!(&result, Err(Error::Refused(text)) if text.starts_with("fetch failed: "));
    let outcome = if refused && seen.is_empty() && fx.pushed() == fx.old {
        Ok(())
    } else {
        Err(format!("result={result:?} other server saw {seen:?}"))
    };
    assert_rows(vec![("T5".to_owned(), outcome)]);
}

/// M5b: the token header is scoped to the remote's URL and is the only header, with redirects
/// off: no request to any other URL can carry it.
#[test]
fn m5b_the_token_header_is_scoped_to_the_remote_url() {
    let remote = Remote::new(DERIVED.to_owned(), Token::parse(TOKEN).expect("token"));
    let settings = remote.settings();
    let headers: Vec<&str> = settings
        .iter()
        .map(|(key, _)| key.as_str())
        .filter(|key| key.to_lowercase().ends_with("extraheader"))
        .collect();
    assert_eq!(headers, ["http.https://github.com/o/r.git.extraHeader"]);
    let get = |name: &str| {
        settings
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, v)| v.as_str())
    };
    assert_eq!(get("http.followRedirects"), Some("false"));
}
