//! Round 5: which operator settings reach the private repository, and how a forwarded value is
//! read before its check.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use crate::{error::Error, scratch::Scratch};

use super::super::network_config::{Setting, forward};
use super::super::program_path::{Context, canonical};
use super::super::untrusted::Roots;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path};
use super::wrappers::{assert_rows, check_served, executable, logging_ssh, served};

// Test review A18: the check does not depend on which config file a value came from.

fn system(key: &str, value: &str) -> Vec<Setting> {
    vec![Setting {
        origin: "file:/etc/gitconfig".to_owned(),
        key: key.to_owned(),
        value: Some(value.to_owned()),
    }]
}

#[test]
fn forward_takes_system_values_and_checks_them() {
    let (tree, empty) = (
        Scratch::new("fw-tree").expect("tree"),
        Scratch::new("fw-empty").expect("empty"),
    );
    let env = vec![(OsString::from("PATH"), absolute_path())];
    let roots = vec![canonical(tree.path())];
    let mut untrusted = Roots::default();
    untrusted.set_top(tree.path());
    let out = Command::new("git")
        .arg("--exec-path")
        .output()
        .expect("exec path");
    let exec_path = vec![PathBuf::from(String::from_utf8_lossy(&out.stdout).trim())];
    let context = Context {
        env: &env,
        roots: &roots,
        cwd: empty.path(),
        exec_path: &exec_path,
    };
    let store =
        forward(&system("credential.helper", "store"), &context, &untrusted).expect("store");
    assert_eq!(
        store.network,
        [("credential.helper".to_owned(), "store".to_owned())]
    );
    let prog = format!("{}/prog", tree.path().display());
    let refused = forward(&system("core.sshcommand", &prog), &context, &untrusted);
    assert!(
        matches!(&refused, Err(text) if text.contains("core.sshcommand")),
        "{refused:?}"
    );
}

#[test]
fn a_bare_credential_helper_resolves_through_the_exec_path() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
    let global = fx.global(&format!(
        "[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n[credential]\n\thelper = cache\n",
        ssh.display()
    ));
    check_served(&fx, &fx.run(&[global], false)).expect("served");
}

// Test review A10: quotes and relative fragments are resolved before the root check.

/// `path` with its last component's second letter quoted: `/a/repo` becomes `/a/r'e'po`.
fn quoted(path: &Path) -> String {
    let text = path.display().to_string();
    let cut = text.rfind('/').map_or(0, |slash| slash + 2);
    format!("{}'{}'{}", &text[..cut], &text[cut..=cut], &text[cut + 1..])
}

fn name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

type Value = fn(&Fixture, &Path, &Path) -> String;

/// Round 6, decision 3: a quote or `~` is refused in both halves, by the character
/// (`grammar`), before any path is read. The other rows refuse the work tree and serve the
/// outside twin.
#[test]
fn forwarded_values_are_unquoted_before_the_check() {
    // Each builder gets the wrapper and a directory: the work tree, or its outside twin.
    let rows: [(&str, Value, Option<&str>); 5] = [
        (
            "quote inside the path",
            |_, w, dir| format!("{} -F {}/cfg", w.display(), quoted(dir)),
            Some("uses '\\''"),
        ),
        // The empty cwd and the work tree are siblings in the temporary directory.
        (
            "relative path from the empty cwd",
            |_, w, dir| format!("{} -F ../{}/cfg", w.display(), name(dir)),
            None,
        ),
        (
            "absolute path",
            |_, w, dir| format!("{} -F {}/cfg", w.display(), dir.display()),
            None,
        ),
        (
            "~/.. in an argument",
            |_, w, dir| format!("{} -F ~/../{}/cfg", w.display(), name(dir)),
            Some("uses '~'"),
        ),
        (
            "~/.. into a sibling",
            |fx, w, dir| {
                let tail = if dir == fx.path() {
                    "prog".to_owned()
                } else {
                    format!("bin/{}", name(w))
                };
                format!("~/../{}/{tail}", name(dir))
            },
            Some("uses '~'"),
        ),
    ];
    let mut outcomes = Vec::new();
    for (row, value, grammar) in rows {
        for inside in [true, false] {
            let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
            let wrapper = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
            let dir = if inside {
                fx.path()
            } else {
                fx.out.path().to_path_buf()
            };
            let value = value(&fx, &wrapper, &dir);
            let text = format!("[core]\n\tsshCommand = {value}\n[ssh]\n\tvariant = simple\n");
            let result = fx.run(&[fx.global(&text)], false);
            let outcome = match (grammar, inside) {
                (Some(reason), _) => refused_named(&fx, &result, reason),
                (None, true) => refused_named(&fx, &result, "inside the work tree"),
                (None, false) => check_served(&fx, &result),
            };
            outcomes.push((format!("{row}, inside={inside}: {value}"), outcome));
        }
    }
    assert_rows(outcomes);
}

/// Refused for `core.sshcommand` naming `reason`, and the tracked program never ran.
fn refused_named(fx: &Fixture, result: &Result<u8, Error>, reason: &str) -> Result<(), String> {
    let named = matches!(result, Err(Error::Refused(t)) if t.contains("core.sshcommand") && t.contains(reason));
    (named && !fx.marker().exists())
        .then_some(())
        .ok_or(format!("{result:?}"))
}

// Test review A2: the operator's global config, read through `GIT_CONFIG_GLOBAL` or from
// `$HOME/.gitconfig`, starts no program in the private repository.

fn global_rows(fx: &Fixture) -> [(&'static str, String); 3] {
    let prog = fx.outside_prog().display().to_string();
    let hooks = fx.out.path().join("hooks");
    for event in [
        "post-checkout",
        "post-rewrite",
        "pre-push",
        "reference-transaction",
    ] {
        executable(
            &hooks.join(event),
            &fs::read_to_string(&prog).expect("prog"),
        );
    }
    [
        (
            "hook command",
            format!(
                "[hook \"x\"]\n\tcommand = {prog}\n\tevent = post-checkout\n\tevent = post-rewrite\n\tevent = pre-push\n"
            ),
        ),
        (
            "hooks path",
            format!("[core]\n\thooksPath = {}\n", hooks.display()),
        ),
        (
            "filter the pull request selects",
            format!("[filter \"x\"]\n\tclean = {prog}\n\tsmudge = {prog}\n"),
        ),
    ]
}

#[test]
fn operator_global_config_never_runs() {
    let mut outcomes = Vec::new();
    for (row, home) in [
        (0, false),
        (1, false),
        (2, false),
        (0, true),
        (1, true),
        (2, true),
    ] {
        let (prog, attributes) = if row == 2 {
            ("cat\n", "f filter=x\n")
        } else {
            (FAIL, NO_ATTRIBUTES)
        };
        let fx = Fixture::new(prog, attributes, SSH);
        let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", "");
        let (name, text) = global_rows(&fx)[row].clone();
        let text = format!(
            "{text}[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n",
            ssh.display()
        );
        let result = if home {
            fs::write(fx.out.path().join(".gitconfig"), text).expect("home config");
            let env = [
                ("PATH", absolute_path()),
                ("HOME", fx.out.path().into()),
                ("GIT_TERMINAL_PROMPT", "0".into()),
            ];
            fx.run_raw(env.into_iter().map(|(n, v)| (n.into(), v)).collect())
        } else {
            fx.run(&[fx.global(&text)], false)
        };
        outcomes.push((
            format!("{name}, from $HOME: {home}"),
            check_served(&fx, &result),
        ));
    }
    assert_rows(outcomes);
}

/// The operator's attributes file asks for a union merge of a file both sides change; read, it
/// would let the rebase succeed. Tracked attributes name another path only to get the conflict.
#[test]
fn operator_attributes_file_is_not_read() {
    for xdg in [false, true] {
        let fx = Fixture::new(FAIL, "x merge=binary\n", SSH);
        let mut ambient = served(&fx);
        let config = if xdg {
            let dir = fx.out.path().join("xdg");
            ambient.push(("XDG_CONFIG_HOME", dir.display().to_string()));
            dir
        } else {
            fx.out.path().join(".config")
        };
        executable(&config.join("git/attributes"), "* merge=union\n");
        let result = fx.run(&ambient, false);
        assert!(
            matches!(&result, Err(Error::Refused(t)) if t.contains("rebase failed")),
            "xdg={xdg}: {result:?}"
        );
        fx.assert_not_pushed();
    }
}

// Test review A9: characters the shell would rewrite are refused, even where the text names no
// root. Each row would run the tracked program, or split differently, if it were let through.

#[test]
fn refuses_shell_forms_the_shell_would_rewrite() {
    let rows = [
        "/bin/sh {parent}/{{name},zz}/prog",
        "/bin/sh {parent}/{escaped}/prog",
        "/usr/bin/true\ncd\nexec {name}/prog",
        "/usr/bin/true\rcd\rexec {name}/prog",
        "/usr/bin/true '{name}",
    ];
    let mut outcomes = Vec::new();
    for template in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let root = fx.path();
        let (parent, name) = (
            root.parent().expect("parent").display().to_string(),
            name(&root),
        );
        let value = template
            .replace("{name}", &name)
            .replace("{parent}", &parent)
            .replace("{escaped}", &format!("{}\\{}", &name[..1], &name[1..]));
        let result = fx.run(
            &[("GIT_SSH_COMMAND", value.clone()), ("HOME", parent)],
            false,
        );
        let named = matches!(&result, Err(Error::Refused(t)) if t.contains("GIT_SSH_COMMAND"));
        let outcome = (named && !fx.marker().exists())
            .then_some(())
            .ok_or(format!("{result:?}"));
        outcomes.push((format!("{value:?}"), outcome));
    }
    assert_rows(outcomes);
}
