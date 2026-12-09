//! Round 6, decision 4: one resolver for every path-kind value. It follows links at every
//! component, a dangling last one included, and refuses a path that lands in a root.
//! Interrogate 7, security review 5 item 7. Every row runs `restack::run` with real Git.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink};

use super::layouts::{refused_with, report};
use super::operator_git::{FAIL, Fixture, HTTPS, NO_ATTRIBUTES, Proxy, SSH};
use super::wrappers::{assert_rows, check_served, logging_ssh, served};

const INSIDE: &str = "inside the work tree";

/// The value of a row, made from its fixture.
type Value = fn(&Fixture) -> String;

#[test]
fn a_dangling_link_into_the_tree_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let (tree, bin) = (fx.path(), fx.out.path().join("bin"));
    fs::create_dir_all(&bin).expect("bin");
    let link = bin.join("link");
    symlink(tree.join("later"), &link).expect("leaf link");
    symlink(bin.join("l2"), bin.join("l1")).expect("chain");
    symlink(tree.join("later"), bin.join("l2")).expect("chain end");
    let name = tree
        .file_name()
        .expect("name")
        .to_string_lossy()
        .into_owned();
    symlink(format!("../../{name}/later"), bin.join("l3")).expect("relative");
    let dir_link = bin.join("dirlink");
    symlink(tree.join("laterdir"), &dir_link).expect("dir link");
    let ssh = logging_ssh(&fx, "opbin", "ssh-wrap", "#!/bin/sh", "");
    let text = |path: &std::path::Path| path.display().to_string();
    let rows: Vec<(&str, String, &str)> = vec![
        ("GIT_SSH", text(&link), ""),
        ("GIT_ASKPASS", text(&link), ""),
        ("SSH_ASKPASS", text(&link), ""),
        ("GIT_SSH_COMMAND", text(&link), ""),
        (
            "GIT_SSH_COMMAND",
            format!("{} -F {}", ssh.display(), link.display()),
            "",
        ),
        ("GIT_SSH", text(&bin.join("l1")), "chained"),
        ("GIT_SSH", text(&bin.join("l3")), "relative target"),
        ("HOME", text(&dir_link), ""),
        ("TMPDIR", text(&dir_link), ""),
        ("GH_CONFIG_DIR", text(&dir_link), ""),
        // Rule-only hardening: a locale path is data, not code.
        ("LC_ALL", text(&dir_link), "rule-only"),
        ("LANG", text(&dir_link), "rule-only"),
    ];
    let mut outcomes = Vec::new();
    for (var, value, note) in rows {
        let row = format!("{var}={value} {note}");
        let mut ambient = served(&fx);
        ambient.push((var, value));
        let result = fx.run(&ambient, false);
        report(&row, &result);
        let outcome = refused_with(&result, &[var, INSIDE]);
        fx.reset_origin();
        outcomes.push((row, outcome));
    }
    assert_rows(outcomes);
}

#[test]
fn a_path_outside_the_tree_still_passes() {
    let mut outcomes = Vec::new();
    let rows: [(&str, Value); 3] = [
        ("GIT_SSH dangling outside", |fx| {
            let link = fx.out.path().join("dangling");
            symlink(fx.out.path().join("missing"), &link).expect("link");
            link.display().to_string()
        }),
        ("GIT_SSH missing outside", |fx| {
            fx.out.path().join("missing/ssh").display().to_string()
        }),
        ("LC_ALL locale name (rule-only)", |_| {
            "en_US.UTF-8".to_owned()
        }),
    ];
    for (row, value) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let var = if row.starts_with("LC_ALL") {
            "LC_ALL"
        } else {
            "GIT_SSH"
        };
        let mut ambient = served(&fx);
        ambient.push((var, value(&fx)));
        let result = fx.run(&ambient, false);
        report(row, &result);
        outcomes.push((row.to_owned(), check_served(&fx, &result)));
    }
    assert_rows(outcomes);
}

// Rule-only hardening: a CA file is data, and the operator made the link (security review 5,
// N5b).

#[test]
fn a_dangling_ca_link_into_the_tree_is_refused() {
    let mut outcomes = Vec::new();
    for inside in [true, false] {
        let proxy = Proxy::start();
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        let link = fx.out.path().join("ca-link");
        let target = if inside {
            fx.path().join("tls/later.pem")
        } else {
            let ca = fx.out.path().join("ca.pem");
            fs::write(&ca, "x\n").expect("ca");
            ca
        };
        symlink(&target, &link).expect("ca link");
        fx.config("http.sslCAInfo", &link.display().to_string());
        let global = fx.global(&format!("[http]\n\tproxy = {}\n", proxy.url()));
        let result = fx.run(&[global], false);
        let row = format!("CA link, inside={inside}");
        report(&row, &result);
        let outcome = if inside {
            refused_with(&result, &["http.sslcainfo", INSIDE]).and_then(|()| {
                (proxy.hits() == 0)
                    .then_some(())
                    .ok_or_else(|| "the proxy was reached".to_owned())
            })
        } else {
            (proxy.hits() >= 1)
                .then_some(())
                .ok_or_else(|| format!("never reached the proxy: {result:?}"))
        };
        outcomes.push((row, outcome));
    }
    assert_rows(outcomes);
}
