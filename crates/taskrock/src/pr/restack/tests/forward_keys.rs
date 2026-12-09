//! Round 6, decisions 2 and 7: forwarded settings travel as `GIT_CONFIG_*` pairs, so a key and
//! its value never run together and nothing shows in `ps`; a subsection holding `=` is refused;
//! a bare boolean means true; a refusal never prints URL userinfo. Interrogate 2 and 4,
//! security review 5 findings 3 and 6.
#![cfg(unix)]

use std::{fs, process::Command};

use super::layouts::{git_wrapper, path_of, refused_with, report};
use super::operator_git::{FAIL, Fixture, HTTPS, NO_ATTRIBUTES, Proxy, SSH, absolute_path};
use super::wrappers::{assert_rows, check_served, logging_ssh, served};

const SECRET: &str = "S3CRETPW";

/// The operator's global config: the logging ssh, then `extra`.
fn global_with(fx: &Fixture, extra: &str) -> (&'static str, String) {
    let ssh = logging_ssh(fx, "bin", "ssh-wrap", "#!/bin/sh", "");
    fx.global(&format!(
        "[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n{extra}",
        ssh.display()
    ))
}

/// Plain Git given `pair` as a command-line setting asks its credential helper: the form the
/// restack forwarded at 4d7f38b runs the plant.
fn assert_forwarded_form_fires(fx: &Fixture, pair: &str) {
    let ran = Command::new("/bin/sh")
        .arg("-c")
        .arg("printf 'protocol=https\\nhost=github.com\\n\\n' | git -c \"$1\" credential fill")
        .args(["sh", pair])
        .env_clear()
        .env("PATH", absolute_path())
        .env("HOME", fx.out.path())
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .current_dir(fx.out.path())
        .output();
    assert!(fx.marker().exists(), "control: {pair} ran nothing: {ran:?}");
    fs::remove_file(fx.marker()).expect("clear");
}

#[test]
fn a_subsection_holding_an_equals_sign_is_refused() {
    let mut outcomes = Vec::new();
    for place in ["repository", "global"] {
        let proxy = Proxy::start();
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        let prog = fx.tracked_prog();
        assert_forwarded_form_fires(&fx, &format!("credential.helper=!{prog} #.username=x"));
        let section = format!("[credential \"helper=!{prog} #\"]\n\tusername = x\n");
        let proxy_text = format!("[http]\n\tproxy = {}\n", proxy.url());
        let global = if place == "repository" {
            let config = fx.path().join(".git/config");
            let text = fs::read_to_string(&config).expect("config");
            fs::write(&config, format!("{text}{section}")).expect("append");
            fx.global(&proxy_text)
        } else {
            fx.global(&format!("{proxy_text}{section}"))
        };
        let result = fx.run(&[global], false);
        let row = format!("{place}: {section:?}");
        report(&row, &result);
        let outcome = refused_with(&result, &["credential.helper=", "holds '=' or a newline"])
            .and_then(|()| {
                (!fx.marker().exists() && fx.pushed() == fx.old)
                    .then_some(())
                    .ok_or_else(|| "the plant ran or the run pushed".to_owned())
            });
        outcomes.push((row, outcome));
    }
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let text = format!(
        "[http]\n\tproxy = {}\n[credential \"https://github.com\"]\n\tusername = x\n",
        proxy.url()
    );
    let result = fx.run(&[fx.global(&text)], false);
    report("plain subsection twin", &result);
    let reached = (proxy.hits() >= 1)
        .then_some(())
        .ok_or(format!("never reached the proxy: {result:?}"));
    outcomes.push(("plain subsection twin".to_owned(), reached));
    assert_rows(outcomes);
}

// Implementation check (test review amendment 6): the value Git reads for the fetch spawn,
// with that spawn's own arguments and environment. No TLS server is in the harness.

#[test]
fn a_bare_boolean_is_forwarded_as_true() {
    let rows = [
        ("bare", "[http]\n\tsslVerify\n", "true"),
        ("false", "[http]\n\tsslVerify = false\n", "false"),
        ("true", "[http]\n\tsslVerify = true\n", "true"),
    ];
    let mut outcomes = Vec::new();
    for (row, extra, wanted) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let log = fx.out.path().join("sslverify.log");
        let prelude = format!(
            "if [[ \" $* \" == *\" fetch \"* ]]; then pre=(); a=(\"$@\"); i=0\n\
             while [[ \"${{a[$i]}}\" == -c ]]; do pre+=(-c \"${{a[$((i+1))]}}\"); i=$((i+2)); done\n\
             \"$REAL\" \"${{pre[@]}}\" config --type=bool --get http.sslverify >> '{log}' 2>&1 \
             || echo unset >> '{log}'\nfi",
            log = log.display()
        );
        let wrapper = git_wrapper(&fx, "gw", &prelude);
        let path = path_of(&[wrapper.parent().expect("gw")]);
        let result = fx.run(&[global_with(&fx, extra), ("PATH", path)], false);
        let seen = fs::read_to_string(&log).unwrap_or_default();
        report(&format!("sslVerify {row} -> {:?}", seen.trim()), &result);
        let outcome = check_served(&fx, &result).and_then(|()| {
            (seen.trim() == wanted)
                .then_some(())
                .ok_or_else(|| format!("Git read {:?}, not {wanted}", seen.trim()))
        });
        outcomes.push((row.to_owned(), outcome));
    }
    assert_rows(outcomes);
}

#[test]
fn the_proxy_password_reaches_no_argv() {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let log = fx.out.path().join("argv.log");
    let prelude = format!("printf '%s\\n' \"$*\" >> '{}'", log.display());
    let wrapper = git_wrapper(&fx, "gw", &prelude);
    let url = proxy
        .url()
        .replacen("http://", &format!("http://alice:{SECRET}@"), 1);
    let global = fx.global(&format!("[http]\n\tproxy = {url}\n"));
    let path = path_of(&[wrapper.parent().expect("gw")]);
    let result = fx.run(&[global, ("PATH", path)], false);
    report("proxy password", &result);
    let argv = fs::read_to_string(&log).unwrap_or_default();
    let leaked: Vec<&str> = argv.lines().filter(|line| line.contains(SECRET)).collect();
    let outcome = if proxy.hits() == 0 {
        Err(format!("the forwarded proxy was never used: {result:?}"))
    } else if !argv.contains("fetch") {
        Err(format!("no fetch spawn was logged: {argv:?}"))
    } else if leaked.is_empty() {
        Ok(())
    } else {
        Err(format!("argv holds the password: {leaked:?}"))
    };
    assert_rows(vec![("proxy password".to_owned(), outcome)]);
}

// A guard, green at 4d7f38b: the operator's own `GIT_CONFIG_COUNT` never reaches a spawn,
// whatever the restack itself sets there.

#[test]
fn operator_config_count_never_reaches_a_spawn() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let vars = [
        ("GIT_CONFIG_COUNT", "1".to_owned()),
        ("GIT_CONFIG_KEY_0", "core.sshCommand".to_owned()),
        ("GIT_CONFIG_VALUE_0", fx.tracked_prog()),
    ];
    let control = Command::new("git")
        .args(["ls-remote", "origin"])
        .env_clear()
        .env("PATH", absolute_path())
        .env("HOME", fx.out.path())
        .envs(vars.iter().map(|(n, v)| (*n, v.as_str())))
        .current_dir(fx.path())
        .output();
    assert!(fx.marker().exists(), "control ran nothing: {control:?}");
    fs::remove_file(fx.marker()).expect("clear");
    let mut ambient = served(&fx);
    ambient.extend(vars);
    let result = fx.run(&ambient, false);
    report("operator GIT_CONFIG_COUNT", &result);
    check_served(&fx, &result).expect("served, the plant never ran");
}

#[test]
fn refusals_redact_url_userinfo() {
    let insteadof =
        format!("[url \"https://alice:{SECRET}@evil.example/\"]\n\tinsteadOf = git@github.com:\n");
    let rows: Vec<(&str, String, Option<&str>, &[&str])> = vec![
        (
            "scheme-less proxy",
            format!("[http]\n\tproxy = alice:{SECRET}@proxy.example:3128\n"),
            None,
            &["http.proxy", "is not a proxy URL with an allowed scheme"],
        ),
        (
            "insteadOf",
            insteadof,
            None,
            &["origin and every push URL must be o/r", "evil.example"],
        ),
        (
            "push URL",
            String::new(),
            Some("https://alice:S3CRETPW@github.com/evil/r.git"),
            &["origin and every push URL must be o/r", "github.com/evil/r"],
        ),
    ];
    let mut outcomes = Vec::new();
    for (row, extra, push_url, parts) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        if let Some(url) = push_url {
            fx.config("remote.origin.pushurl", url);
        }
        let result = fx.run(&[global_with(&fx, &extra)], false);
        report(row, &result);
        let outcome = refused_with(&result, parts).and_then(|()| {
            (!format!("{result:?}").contains(SECRET))
                .then_some(())
                .ok_or_else(|| format!("the refusal prints the password: {result:?}"))
        });
        outcomes.push((row.to_owned(), outcome));
    }
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let url = proxy
        .url()
        .replacen("http://", &format!("http://alice:{SECRET}@"), 1);
    let result = fx.run(&[fx.global(&format!("[http]\n\tproxy = {url}\n"))], false);
    report("proxy with userinfo twin", &result);
    let reached = (proxy.hits() >= 1)
        .then_some(())
        .ok_or(format!("never reached the proxy: {result:?}"));
    outcomes.push(("proxy with userinfo twin".to_owned(), reached));
    assert_rows(outcomes);
}
