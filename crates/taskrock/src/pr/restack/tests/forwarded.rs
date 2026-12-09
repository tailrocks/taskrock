//! Round 5: the operator settings that fetch and push forward. A value that names a file in the
//! work tree is refused, and every other spelling the operator uses keeps working: a multicall
//! symlink keeps its name, a plain absolute path stands in for `~` and quotes (refused since
//! round 6), and a tracked file named like a bare word does not veto it.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink};

use crate::error::Error;

use super::layouts::refused_with;
use super::operator_git::{FAIL, Fixture, HTTPS, NO_ATTRIBUTES, Proxy, SSH, path_with};
use super::wrappers::{assert_rows, check_served, executable, logging_ssh, served, ssh_config};

/// A credential helper outside the tree that logs its arguments to `<out>/helper.log`.
fn logging_helper(fx: &Fixture, dir: &str, name: &str) -> std::path::PathBuf {
    let helper = fx.out.path().join(dir).join(name);
    let log = fx.out.path().join("helper.log");
    executable(
        &helper,
        &format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> '{}'\n", log.display()),
    );
    helper
}

fn helper_log(fx: &Fixture) -> String {
    fs::read_to_string(fx.out.path().join("helper.log")).unwrap_or_default()
}

fn control() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let result = fx.run(&served(&fx), false);
    check_served(&fx, &result).expect("control");
}

// Interrogate 5: repository `http.*` TLS paths that point into the work tree.

#[test]
fn tls_paths_into_the_tree_are_refused() {
    let keys = [
        "http.https://github.com/.sslCAInfo",
        "http.sslCAPath",
        "http.https://github.com/.sslCAPath",
        "http.https://github.com/.sslCert",
        "http.https://github.com/.sslKey",
    ];
    let mut rows = Vec::new();
    for key in keys {
        let proxy = Proxy::start();
        let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        fx.track(&[("tls/ca.pem", "x\n")]);
        fx.config(key, &fx.path().join("tls/ca.pem").display().to_string());
        let global = fx.global(&format!("[http]\n\tproxy = {}\n", proxy.url()));
        let result = fx.run(&[global], false);
        let named = matches!(&result, Err(Error::Refused(text)) if text.to_lowercase().contains(&key.to_lowercase()));
        let outcome = (named && proxy.hits() == 0 && fx.pushed() == fx.old)
            .then_some(())
            .ok_or_else(|| format!("hits={} {result:?}", proxy.hits()));
        rows.push((key.to_owned(), outcome));
    }
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let ca = fx.out.path().join("ca.pem");
    fs::write(&ca, "x\n").expect("ca outside the tree");
    fx.config(
        "http.https://github.com/.sslCAInfo",
        &ca.display().to_string(),
    );
    let global = fx.global(&format!("[http]\n\tproxy = {}\n", proxy.url()));
    let result = fx.run(&[global], false);
    let reached = (proxy.hits() == 1)
        .then_some(())
        .ok_or(format!("hits={} {result:?}", proxy.hits()));
    rows.push(("CA outside the tree reaches the proxy".to_owned(), reached));
    assert_rows(rows);
}

// Interrogate 7: a multicall program dispatches on the name it was started by.

#[test]
fn multicall_ssh_symlink_keeps_its_name() {
    let mut rows = Vec::new();
    for link in [false, true] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let prelude = "[ \"$(basename \"$0\")\" = sshw ] || { echo unknown applet >&2; exit 127; }";
        let multi = logging_ssh(&fx, "opbin", "multi", "#!/bin/sh", prelude);
        let sshw = multi.with_file_name("sshw");
        if link {
            symlink("multi", &sshw).expect("symlink");
        } else {
            fs::copy(&multi, &sshw).expect("copy");
        }
        let result = fx.run(&[ssh_config(&fx, &sshw.display().to_string())], false);
        rows.push((format!("symlink={link}"), check_served(&fx, &result)));
    }
    assert_rows(rows);
}

// Interrogate 8, then round 6 decision 3: `~` and quotes in a forwarded command are refused
// (the shell would read them), and each accepted half keeps working spelled plainly: an
// absolute `-i`, an unquoted `-o`, an absolute `--file`. An include through `~` is Git's own
// reading and still works.

#[test]
fn tilde_and_quotes_in_operator_values() {
    control();
    let mut rows = Vec::new();
    for (row, words, refused) in [
        (
            "sshCommand ~",
            "-i ~/.ssh/id_work -o IdentitiesOnly=yes",
            Some("uses '~'"),
        ),
        (
            "sshCommand absolute -i",
            "-i {out}/.ssh/id_work -o IdentitiesOnly=yes",
            None,
        ),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
        let words = words.replace("{out}", &fx.out.path().display().to_string());
        let value = format!("{} {words}", ssh.display());
        let result = fx.run(&[ssh_config(&fx, &value)], false);
        rows.push((row.to_owned(), outcome(&fx, &result, refused)));
    }
    for (row, option, refused) in [
        (
            "GIT_SSH_COMMAND quotes",
            "'StrictHostKeyChecking=accept-new'",
            Some("uses '\\''"),
        ),
        (
            "GIT_SSH_COMMAND unquoted",
            "StrictHostKeyChecking=accept-new",
            None,
        ),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
        let ambient = [
            fx.global("[ssh]\n\tvariant = simple\n"),
            ("GIT_SSH_COMMAND", format!("{} -o {option}", ssh.display())),
        ];
        let result = fx.run(&ambient, false);
        rows.push((row.to_owned(), outcome(&fx, &result, refused)));
    }

    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
    let work = format!(
        "[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n",
        ssh.display()
    );
    fs::write(fx.out.path().join("gitconfig-work"), work).expect("included config");
    fx.config("include.path", "~/gitconfig-work");
    let result = fx.run(&[], false);
    rows.push(("include.path ~".to_owned(), check_served(&fx, &result)));

    rows.extend(credential_file_rows());
    assert_rows(rows);
}

/// A credential helper with `--file` through `~` (refused) and as an absolute path.
fn credential_file_rows() -> Vec<(String, Result<(), String>)> {
    let mut rows = Vec::new();
    for (row, file, refused) in [
        (
            "credential.helper ~",
            "~/.git-credentials",
            Some("uses '~'"),
        ),
        (
            "credential.helper absolute --file",
            "{out}/.git-credentials",
            None,
        ),
    ] {
        let proxy = Proxy::start();
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        let helper = logging_helper(&fx, "helper", "cred");
        let file = file.replace("{out}", &fx.out.path().display().to_string());
        let global = fx.global(&format!(
            "[http]\n\tproxy = {}\n[credential]\n\thelper = {} --file {file}\n",
            proxy.url(),
            helper.display()
        ));
        let result = fx.run(&[global], false);
        let consulted = helper_log(&fx).contains("--file");
        let outcome = match refused {
            Some(reason) => refused_with(&result, &[reason])
                .and_then(|()| (!consulted).then_some(()).ok_or("consulted".to_owned())),
            None => consulted.then_some(()).ok_or(format!("{result:?}")),
        };
        rows.push((row.to_owned(), outcome));
    }
    rows
}

/// Served, or refused naming `reason` with nothing pushed.
fn outcome(fx: &Fixture, result: &Result<u8, Error>, refused: Option<&str>) -> Result<(), String> {
    match refused {
        None => check_served(fx, result),
        Some(reason) => refused_with(result, &[reason, "outside the work tree"]).and_then(|()| {
            (fx.pushed() == fx.old)
                .then_some(())
                .ok_or("the run pushed".to_owned())
        }),
    }
}

// Interrogate 9: a tracked file named like a bare word of an operator value.

#[test]
fn tracked_names_do_not_veto_operator_words() {
    control();
    let mut rows = Vec::new();
    let proxy = Proxy::start();
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    fx.track(&[("auth/x", "x\n")]);
    let gh = logging_helper(&fx, "ghbin", "gh");
    let global = fx.global(&format!(
        "[http]\n\tproxy = {}\n[credential]\n\thelper =\n\thelper = !gh auth git-credential\n",
        proxy.url()
    ));
    let bin = gh.parent().expect("bin").display().to_string();
    let result = fx.run(&[global, path_with(&bin)], false);
    let log = helper_log(&fx);
    let consulted = log
        .contains("auth git-credential")
        .then_some(())
        .ok_or(format!("{result:?}"));
    rows.push(("tracked auth/".to_owned(), consulted));

    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.track(&[("yes", "x\n")]);
    let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
    let value = format!("{} -o BatchMode=yes", ssh.display());
    let result = fx.run(&[ssh_config(&fx, &value)], false);
    rows.push(("tracked yes".to_owned(), check_served(&fx, &result)));
    assert_rows(rows);
}
