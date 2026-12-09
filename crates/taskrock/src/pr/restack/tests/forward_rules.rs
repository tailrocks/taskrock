//! Round 5: which operator settings reach the private repository, and how a forwarded value is
//! read before its check.
#![cfg(unix)]

use std::fs;

use crate::error::Error;

use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path};
use super::wrappers::{assert_rows, check_served, executable};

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
        let (name, text) = global_rows(&fx)[row].clone();
        let result = if home {
            fs::write(fx.out.path().join(".gitconfig"), text).expect("home config");
            let env = [
                ("PATH", absolute_path()),
                ("HOME", fx.out.path().into()),
                ("GIT_TERMINAL_PROMPT", "0".into()),
            ];
            fx.run_raw(env.into_iter().map(|(n, v)| (n.into(), v)).collect())
        } else {
            fx.run(&[fx.global(&text)])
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
        let mut ambient: Vec<(&str, String)> = Vec::new();
        let config = if xdg {
            let dir = fx.out.path().join("xdg");
            ambient.push(("XDG_CONFIG_HOME", dir.display().to_string()));
            dir
        } else {
            fx.out.path().join(".config")
        };
        executable(&config.join("git/attributes"), "* merge=union\n");
        let result = fx.run(&ambient);
        assert!(
            matches!(&result, Err(Error::Refused(t)) if t.contains("rebase failed")),
            "xdg={xdg}: {result:?}"
        );
        fx.assert_not_pushed();
    }
}

// Test review A9: characters the shell would rewrite are refused, even where the text names no
// root. Each row would run the tracked program, or split differently, if it were let through.
