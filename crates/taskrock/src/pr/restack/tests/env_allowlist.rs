//! Round 5: the environment of every spawn is an allowlist. A variable that is not listed never
//! reaches `gh`, Git or a program Git starts, and a listed value that names the work tree is
//! refused. The lists here are written out by hand, not read from the production table.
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
use super::wrappers::{assert_rows, check_served, executable, logging_ssh, ssh_config};

const DROPPED: [&str; 31] = [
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
    let prog = out.join("prog");
    executable(&prog, "#!/bin/sh\n");
    let prog = prog.display().to_string();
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
        "http_proxy",
        "https_proxy",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "all_proxy",
        "NO_PROXY",
        "no_proxy",
    ]
    .iter()
    .map(|name| (*name, "x".to_owned()))
    .collect();
    for name in [
        "HOME",
        "TMPDIR",
        "SSH_AUTH_SOCK",
        "GH_CONFIG_DIR",
        "XDG_CONFIG_HOME",
    ] {
        kept.push((name, dir.clone()));
    }
    kept.push((
        "GIT_CONFIG_GLOBAL",
        out.join("gitconfig").display().to_string(),
    ));
    for name in ["GIT_SSH", "GIT_ASKPASS", "SSH_ASKPASS"] {
        kept.push((name, prog.clone()));
    }
    kept.push(("GIT_SSH_COMMAND", format!("{prog} -o BatchMode=yes")));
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
    let prog = raw.join("prog");
    executable(&prog, "#!/bin/sh\n");
    std::fs::write(raw.join("cfg"), "Host *\n").expect("cfg");
    let text = |path: PathBuf| path.display().to_string();
    let rows: Vec<(&str, String)> = vec![
        ("HOME", text(raw.clone())),
        ("HOME", text(canonical.join("x"))),
        ("HOME", text(link.join("x"))),
        ("TMPDIR", text(raw.join("tmp"))),
        ("SSH_AUTH_SOCK", text(raw.join("agent"))),
        ("GH_CONFIG_DIR", text(raw.join("gh"))),
        ("GIT_SSH", text(prog.clone())),
        ("GIT_ASKPASS", text(prog.clone())),
        ("SSH_ASKPASS", text(link.join("prog"))),
        ("GIT_SSH", text(link.join("prog"))),
        ("GIT_ASKPASS", text(link.join("prog"))),
        (
            "GIT_SSH_COMMAND",
            format!("ssh -F {}", link.join("cfg").display()),
        ),
        (
            "GIT_SSH_COMMAND",
            format!("ssh -F{}", link.join("cfg").display()),
        ),
        ("GIT_SSH_COMMAND", format!("/bin/sh {}", prog.display())),
        (
            "GIT_SSH_COMMAND",
            format!("/bin/sh {}", link.join("prog").display()),
        ),
        ("GH_TOKEN", format!("tok{}", raw.display())),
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
        ("GIT_SSH", text(missing.join("ssh"))),
        ("GIT_ASKPASS", text(missing.join("askpass"))),
        ("GIT_SSH_COMMAND", text(missing.join("ssh"))),
        (
            "GIT_SSH_COMMAND",
            format!("ssh -F {}", missing.join("cfg").display()),
        ),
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
        let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/bash", "");
        let mut ambient = vec![ssh_config(&fx, &ssh.display().to_string())];
        if planted {
            ambient.push(("BASH_ENV", fx.path().join("pwn.sh").display().to_string()));
        }
        let result = fx.run(&ambient, false);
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
        let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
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
        let ambient = [
            ssh_config(&fx, &ssh.display().to_string()),
            path_with(&bin.display().to_string()),
        ];
        let result = fx.run(&ambient, false);
        rows.push((format!("symlink={link}"), check_served(&fx, &result)));
    }
    assert_rows(rows);
}
