//! Round 7, premise 2: the proxy comes only from the environment as a URL, and the CA bundle only
//! from `GIT_SSL_CAINFO` or `SSL_CERT_FILE` as a file outside every root.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink};

use crate::error::Error;

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::ignored_settings::check;
use super::layouts::{git_wrapper, path_of, refused_unrun, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, Proxy};
use super::wrappers::assert_rows;

#[test]
fn e1_e2_an_environment_proxy_carries_the_network_calls() {
    let mut rows = Vec::new();
    for var in ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"] {
        let proxy = Proxy::start();
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let result = Run {
            ambient: vec![(var, proxy.url())],
            ..Run::default()
        }
        .go(&fx);
        let name = format!("E1/E2 {var}");
        report(&name, &result);
        let failed =
            matches!(&result, Err(Error::Refused(text)) if text.starts_with("fetch failed: "));
        let outcome = if failed && proxy.hits() > 0 {
            Ok(())
        } else {
            Err(format!("result={result:?} hits={}", proxy.hits()))
        };
        rows.push((name, outcome));
    }
    assert_rows(rows);
}

#[test]
fn e3_e4_a_proxy_that_is_not_a_url_is_refused_without_its_password() {
    let mut rows = Vec::new();
    for (row, var, value) in [
        ("E3 a path", "HTTPS_PROXY", "/usr/bin/env"),
        ("E3 a path", "ALL_PROXY", "/usr/bin/env"),
        (
            "E4 ftp with a password",
            "HTTPS_PROXY",
            "ftp://op:pw0secret@127.0.0.1:1",
        ),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![(var, value.to_owned())],
            server: Some(&server),
            ..Run::default()
        }
        .go(&fx);
        let name = format!("{row} {var}");
        report(&name, &result);
        let text = format!("{var} is refused: the value is not a proxy URL with an allowed scheme");
        let outcome = refused_unrun(&fx, &result, &[&text]).and_then(|()| match &result {
            Err(Error::Refused(text)) if text.contains("pw0secret") => {
                Err("the refusal shows the password".to_owned())
            }
            _ => Ok(()),
        });
        rows.push((name, outcome));
    }
    assert_rows(rows);
}

#[test]
fn e5_ca_variables_reach_the_network_calls() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let ca = fx.out.path().join("ca.pem");
    fs::write(&ca, "outside\n").expect("ca");
    let log = fx.out.path().join("git.log");
    let wrapper = git_wrapper(
        &fx,
        "wbin",
        &format!(
            "{{ printf 'CALL %s\\n' \"$*\"; env; }} >> '{}'",
            log.display()
        ),
    );
    let ca = ca.display().to_string();
    let ambient = vec![
        ("PATH", path_of(&[wrapper.parent().expect("dir")])),
        ("GIT_SSL_CAINFO", ca.clone()),
        ("SSL_CERT_FILE", ca.clone()),
    ];
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient,
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("E5 GIT_SSL_CAINFO and SSL_CERT_FILE", &result);
    let text = fs::read_to_string(&log).unwrap_or_default();
    let fetch = text
        .split("CALL ")
        .find(|call| call.split_whitespace().any(|w| w == "fetch"))
        .unwrap_or("");
    let outcome = check(&fx, &server, &result, None).and_then(|()| {
        let wanted = [
            format!("GIT_SSL_CAINFO={ca}\n"),
            format!("SSL_CERT_FILE={ca}\n"),
        ];
        let missing: Vec<&String> = wanted
            .iter()
            .filter(|line| !fetch.contains(line.as_str()))
            .collect();
        missing
            .is_empty()
            .then_some(())
            .ok_or_else(|| format!("the fetch call lacks {missing:?}"))
    });
    assert_rows(vec![("E5".to_owned(), outcome)]);
}

#[test]
fn e6_a_ca_variable_naming_a_tracked_file_is_refused() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[("ca.pem", "tracked\n")]);
    let link = fx.out.path().join("calink");
    symlink(fx.path().join("ca.pem"), &link).expect("link");
    let mut rows = Vec::new();
    for var in ["GIT_SSL_CAINFO", "SSL_CERT_FILE"] {
        for value in [fx.path().join("ca.pem"), link.clone()] {
            let value = value.display().to_string();
            let server = Server::start(fx.out.path(), Mode::Open);
            let result = Run {
                ambient: vec![(var, value.clone())],
                server: Some(&server),
                ..Run::default()
            }
            .go(&fx);
            let name = format!("E6 {var}={value}");
            report(&name, &result);
            let text = format!("{var} is refused: \"{value}\" is inside the work tree");
            rows.push((name, refused_unrun(&fx, &result, &[&text])));
            fx.reset_origin();
        }
    }
    assert_rows(rows);
}
