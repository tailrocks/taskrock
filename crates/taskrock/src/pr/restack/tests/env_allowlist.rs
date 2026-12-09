//! Round 5: the environment of every spawn is an allowlist. A variable that is not listed never
//! reaches `gh`, Git or a program Git starts, a listed path that lies in the work tree is
//! refused, and a proxy variable holds a proxy URL. The lists here are written out by hand, not read from the production table.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    os::unix::fs::symlink,
    path::{Path, PathBuf},
};

use crate::scratch::Scratch;

use super::super::Sealed;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path, path_with};
use super::wrappers::{assert_rows, check_served, executable, network_probe};

const DROPPED: [&str; 38] = [
    "http_proxy",
    "HTTP_PROXY",
    "SSH_AUTH_SOCK",
    "GIT_SSH",
    "GIT_SSH_COMMAND",
    "GIT_ASKPASS",
    "SSH_ASKPASS",
    "BASH_ENV",
    "ENV",
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "DYLD_INSERT_LIBRARIES",
    "DYLD_LIBRARY_PATH",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "PERL5OPT",
    "PERL5LIB",
    "RUBYOPT",
    "RUBYLIB",
    "NODE_OPTIONS",
    "SHELL",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
    "GIT_SHALLOW_FILE",
    "GIT_GRAFT_FILE",
    "GIT_REPLACE_REF_BASE",
    "GIT_ATTR_SOURCE",
    "GIT_CEILING_DIRECTORIES",
    "GIT_TEMPLATE_DIR",
    "GIT_EXTERNAL_DIFF",
    "GIT_CONFIG_SYSTEM",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_EXEC_PATH",
    "GIT_DIR",
    "GIT_PROXY_COMMAND",
    "TASKROCK_UNLISTED",
];

fn env(pairs: &[(&str, String)]) -> Vec<(OsString, OsString)> {
    let mut env = vec![(OsString::from("PATH"), absolute_path())];
    env.extend(
        pairs
            .iter()
            .map(|(n, v)| (OsString::from(n), OsString::from(v))),
    );
    env
}

fn names(sealed: &Sealed) -> Vec<String> {
    sealed
        .vars()
        .map(|(name, _)| name.to_string_lossy().into_owned())
        .collect()
}

/// Every allowlisted name with a value outside the tree, kind by kind.
fn kept(out: &Path) -> Vec<(&'static str, String)> {
    let dir = out.display().to_string();
    let ca = out.join("ca.pem");
    fs::write(&ca, "x\n").expect("ca");
    let mut kept: Vec<(&str, String)> = [
        "USER",
        "LOGNAME",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "TERM",
        "GH_TOKEN",
        "GITHUB_TOKEN",
        "GH_HOST",
        "GIT_TERMINAL_PROMPT",
        "GIT_AUTHOR_NAME",
        "GIT_AUTHOR_EMAIL",
        "GIT_COMMITTER_NAME",
        "GIT_COMMITTER_EMAIL",
        "EMAIL",
        "NO_PROXY",
        "no_proxy",
    ]
    .iter()
    .map(|name| (*name, "x".to_owned()))
    .collect();
    for name in ["HOME", "TMPDIR", "GH_CONFIG_DIR", "XDG_CONFIG_HOME"] {
        kept.push((name, dir.clone()));
    }
    for name in ["GIT_SSL_CAINFO", "SSL_CERT_FILE", "GIT_CONFIG_GLOBAL"] {
        kept.push((name, ca.display().to_string()));
    }
    for (name, url) in [
        ("https_proxy", "http://proxy.example:3128"),
        ("HTTPS_PROXY", "https://proxy.example"),
        ("ALL_PROXY", "socks5h://proxy.example:1080"),
        ("all_proxy", "socks4a://proxy.example"),
    ] {
        kept.push((name, url.to_owned()));
    }
    kept
}

#[test]
fn sealed_env_is_an_allowlist() {
    let (root, out) = (
        Scratch::new("allow-root").expect("root"),
        Scratch::new("allow-out").expect("out"),
    );
    fs::create_dir(root.path().join(".git")).expect("a work tree");
    let inside = root.path().join("x").display().to_string();
    let kept = kept(out.path());
    let mut pairs: Vec<(&str, String)> =
        DROPPED.iter().map(|name| (*name, inside.clone())).collect();
    pairs.extend(kept.iter().cloned());
    let sealed = Sealed::new(&env(&pairs), root.path()).expect("sealed");
    let present = names(&sealed);
    let leaked: Vec<&str> = DROPPED
        .iter()
        .copied()
        .filter(|n| present.iter().any(|p| p == n))
        .collect();
    let missing: Vec<&str> = kept
        .iter()
        .map(|(n, _)| *n)
        .filter(|n| !present.iter().any(|p| p == n))
        .collect();
    assert!(
        leaked.is_empty() && missing.is_empty(),
        "leaked {leaked:?}, missing {missing:?}"
    );
}

#[test]
fn sealed_env_refuses_a_kept_value_naming_the_tree() {
    let (root, out) = (
        Scratch::new("kept-root").expect("root"),
        Scratch::new("kept-out").expect("out"),
    );
    fs::create_dir(root.path().join(".git")).expect("a work tree");
    let raw = root.path().to_path_buf();
    let canonical = raw.canonicalize().expect("canonical");
    let link = out.path().join("link");
    symlink(&raw, &link).expect("link");
    std::fs::write(raw.join("ca.pem"), "x\n").expect("ca");
    let text = |path: PathBuf| path.display().to_string();
    let rows: Vec<(&str, String)> = vec![
        ("HOME", text(raw.clone())),
        ("HOME", text(canonical.join("x"))),
        ("HOME", text(link.join("x"))),
        ("TMPDIR", text(raw.join("tmp"))),
        ("GH_CONFIG_DIR", text(raw.join("gh"))),
        ("GIT_SSL_CAINFO", text(raw.join("ca.pem"))),
        ("GIT_SSL_CAINFO", text(link.join("ca.pem"))),
        ("SSL_CERT_FILE", text(canonical.join("ca.pem"))),
        ("SSL_CERT_FILE", text(link.join("ca.pem"))),
        ("GIT_CONFIG_GLOBAL", text(raw.join("ca.pem"))),
        ("GIT_CONFIG_GLOBAL", text(link.join("ca.pem"))),
        ("HTTPS_PROXY", "proxy.example:3128".to_owned()),
        ("https_proxy", "ftp://proxy.example".to_owned()),
        ("ALL_PROXY", text(raw.join("sock"))),
        ("all_proxy", "http://".to_owned()),
    ];
    let accepted: Vec<String> = rows
        .iter()
        .filter(|(name, value)| Sealed::new(&env(&[(name, value.clone())]), &raw).is_ok())
        .map(|(name, value)| format!("{name}={value}"))
        .collect();
    assert!(accepted.is_empty(), "accepted:\n{}", accepted.join("\n"));
}

// Decision on round 4: a path is compared after it is canonicalized, and a path that does not
// exist cannot run or be read, so it passes.

#[test]
fn sealed_env_accepts_a_path_that_does_not_exist() {
    let (root, out) = (
        Scratch::new("missing-root").expect("root"),
        Scratch::new("missing-out").expect("out"),
    );
    fs::create_dir(root.path().join(".git")).expect("a work tree");
    let missing = out.path().join("missing");
    let text = |path: PathBuf| path.display().to_string();
    let rows: Vec<(&str, String)> = vec![
        ("GIT_SSL_CAINFO", text(missing.join("ca.pem"))),
        ("SSL_CERT_FILE", text(missing.join("ca.pem"))),
        ("GIT_CONFIG_GLOBAL", text(missing.join("gitconfig"))),
        ("GIT_CONFIG_GLOBAL", "/dev/null".to_owned()),
        ("HOME", text(missing.clone())),
    ];
    let refused: Vec<String> = rows
        .iter()
        .filter_map(|(name, value)| {
            Sealed::new(&env(&[(name, value.clone())]), root.path())
                .err()
                .map(|error| format!("{name}={value}: {error}"))
        })
        .collect();
    assert!(refused.is_empty(), "refused:\n{}", refused.join("\n"));
}

// Security review 4, E2b: `BASH_ENV` makes every bash script the operator runs source a file.

#[test]
fn bash_env_never_reaches_a_wrapper() {
    let mut rows = Vec::new();
    for planted in [false, true] {
        let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let pwn = format!("printf ran >> '{}'\n", fx.marker().display());
        fx.track(&[("pwn.sh", &pwn)]);
        let mut ambient = vec![network_probe(&fx, ":")];
        if planted {
            ambient.push(("BASH_ENV", fx.path().join("pwn.sh").display().to_string()));
        }
        let result = fx.run(&ambient);
        rows.push((
            format!("BASH_ENV planted={planted}"),
            check_served(&fx, &result),
        ));
    }
    assert_rows(rows);
}

// Test review A20: `git` is started by the name it was found by, like `gh`.

#[test]
fn git_multicall_symlink_keeps_its_name() {
    let real = std::env::split_paths(&absolute_path())
        .map(|dir| dir.join("git"))
        .find(|candidate| candidate.is_file())
        .expect("a git on PATH");
    let mut rows = Vec::new();
    for link in [false, true] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let bin = fx.out.path().join("gitbin");
        let multi = bin.join("multi");
        let body = format!(
            "#!/bin/sh\n[ \"$(basename \"$0\")\" = git ] && exec '{}' \"$@\"\necho unknown applet >&2\nexit 127\n",
            real.display()
        );
        executable(&multi, &body);
        if link {
            symlink("multi", bin.join("git")).expect("symlink");
        } else {
            std::fs::copy(&multi, bin.join("git")).expect("copy");
        }
        let ambient = [path_with(&bin.display().to_string())];
        let result = fx.run(&ambient);
        rows.push((format!("symlink={link}"), check_served(&fx, &result)));
    }
    assert_rows(rows);
}
