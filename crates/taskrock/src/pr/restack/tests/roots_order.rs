//! Round 7, interrogate 6 finding 5 and decision 4: a `PATH` directory that only `core.worktree`
//! makes a work tree is a root before any `git` runs, so its `git` never runs, honest or not.
#![cfg(unix)]

use std::{fs, path::Path};

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::ignored_settings::check;
use super::layouts::{git_wrapper, path_of, refused_with, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::wrappers::assert_rows;

/// How the operator's repository names `<out>/hostile` as its work tree.
#[derive(Clone, Copy)]
enum Names {
    Config,
    ConfigWorktree,
}

fn name_hostile(fx: &Fixture, names: Names) -> std::path::PathBuf {
    let hostile = fx.out.path().join("hostile");
    fs::create_dir_all(&hostile).expect("hostile");
    let value = hostile.display().to_string();
    match names {
        Names::Config => fx.config("core.worktree", &value),
        Names::ConfigWorktree => {
            fx.config("extensions.worktreeConfig", "true");
            assert!(git(
                &fx.path(),
                &["config", "--worktree", "core.worktree", &value]
            ));
        }
    }
    hostile
}

/// A logging `git` at `<dir>/git` that runs `prelude` first; shown live, then its log cleared.
pub(super) fn logging_git(
    fx: &Fixture,
    dir: &str,
    prelude: &str,
) -> (std::path::PathBuf, std::path::PathBuf) {
    let log = fx.out.path().join(format!("{}.log", dir.replace('/', "-")));
    let body = format!(
        "{{ printf 'CALL %s\\n' \"$*\"; env; }} >> '{}'\n{prelude}",
        log.display()
    );
    let wrapper = git_wrapper(fx, dir, &body);
    let control = std::process::Command::new(&wrapper).arg("version").output();
    assert!(
        log.exists(),
        "control: {} is not live: {control:?}",
        wrapper.display()
    );
    fs::remove_file(&log).expect("clear the log");
    (wrapper.parent().expect("dir").to_path_buf(), log)
}

fn hostile_row(name: &str, names: Names, prelude: &str) -> (String, Result<(), String>) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    name_hostile(&fx, names);
    let (bin, log) = logging_git(&fx, "hostile/bin", prelude);
    let server = Server::start(fx.out.path(), Mode::Open);
    let ambient = vec![("PATH", path_of(&[&bin]))];
    let result = Run {
        ambient,
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report(name, &result);
    let text = format!(
        "PATH entry {} is a dangling link or inside the work tree; restack refuses it",
        bin.display()
    );
    let ran = fs::read_to_string(&log).unwrap_or_default();
    eprintln!(
        "ROW   hostile git calls={} token_seen={}",
        ran.matches("CALL ").count(),
        ran.contains("GH_TOKEN=")
    );
    let outcome = refused_with(&result, &[&text]).and_then(|()| {
        (ran.is_empty() && server.requests().is_empty())
            .then_some(())
            .ok_or_else(|| {
                format!(
                    "the hostile git ran: {} calls",
                    ran.matches("CALL ").count()
                )
            })
    });
    (name.to_owned(), outcome)
}

/// Lies: fails every question about the roots, answers the rest.
pub(super) const LIAR: &str =
    "case \"$*\" in *show-toplevel*|*worktree*|*git-dir*|*git-common-dir*) exit 1;; esac";

#[test]
fn r1_an_honest_git_in_a_core_worktree_path_entry_never_runs() {
    assert_rows(vec![
        hostile_row("R1 core.worktree in config", Names::Config, ""),
        hostile_row(
            "R1 core.worktree in config.worktree",
            Names::ConfigWorktree,
            "",
        ),
    ]);
}

#[test]
fn r1_lie_a_lying_git_in_a_core_worktree_path_entry_never_runs() {
    assert_rows(vec![
        hostile_row("R1-lie core.worktree in config", Names::Config, LIAR),
        hostile_row(
            "R1-lie core.worktree in config.worktree",
            Names::ConfigWorktree,
            LIAR,
        ),
    ]);
}

#[test]
fn rt_a_git_outside_the_core_worktree_serves_without_a_gh_variable() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    name_hostile(&fx, Names::Config);
    let (bin, log) = logging_git(&fx, "okbin", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let ambient = vec![("PATH", path_of(&[Path::new(&bin)]))];
    let result = Run {
        ambient,
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("R-T git outside <hostile>", &result);
    let ran = fs::read_to_string(&log).unwrap_or_default();
    let outcome = check(&fx, &server, &result, None).and_then(|()| {
        if ran.is_empty() {
            Err("the outside git recorded no call".to_owned())
        } else if ran.contains("GH_TOKEN=") {
            Err("a git call saw GH_TOKEN".to_owned())
        } else {
            Ok(())
        }
    });
    assert_rows(vec![("R-T".to_owned(), outcome)]);
}
