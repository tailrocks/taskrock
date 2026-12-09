//! The operator's environment and global config reach Git only through network commands, and
//! never through a file the pull request tracks. Each test plants a tracked program, aims the
//! operator's environment or global config at it, and asserts that the marker it writes
//! (outside the work tree) never appears.
//!
//! `Fixture::run` gives the operator `HOME` (the scratch folder), `GIT_CONFIG_GLOBAL=/dev/null`,
//! `GIT_TERMINAL_PROMPT=0` and an absolute-only `PATH`. A test overrides any of them with
//! `ambient`; the ones a test relies on are named in the test.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink};

use crate::error::Error;

use super::super::Git;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path, path_with};
use super::real_git::Repo;

fn repo_text(fx: &Fixture, tail: &str) -> String {
    format!("{}{tail}", fx.path().display())
}

/// Every row must be refused naming `key` with the program unrun; the failing rows are listed.
fn assert_rows_refused(rows: &[(String, Result<u8, Error>, Fixture)], key: &str) {
    let failing: Vec<String> = rows
        .iter()
        .filter(|(_, result, fx)| {
            let named = matches!(result, Err(Error::Refused(text)) if text.to_lowercase().contains(&key.to_lowercase()));
            fx.marker().exists() || !named || fx.head() != fx.old
        })
        .map(|(row, result, fx)| format!("{row}: ran={} {result:?}", fx.marker().exists()))
        .collect();
    assert!(
        failing.is_empty(),
        "rows not refused:\n{}",
        failing.join("\n")
    );
}

// Finding 1: an include or a config file reached through the operator's global config.

#[test]
fn network_operations_refuse_a_tracked_include_with_a_home_relative_program() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let include = repo_text(&fx, "/tracked-home.gitconfig");
    let global = fx.global(&format!("[include]\n\tpath = {include}\n"));
    let result = fx.run(&[global, ("HOME", repo_text(&fx, ""))], false);
    fx.assert_refused_unrun(&result, "tracked-home.gitconfig");
}

#[test]
fn network_operations_refuse_a_tracked_includeif_gitdir_with_a_home_relative_program() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let canonical = fx.path().canonicalize().expect("canonical root");
    let include = repo_text(&fx, "/tracked-home.gitconfig");
    let global = fx.global(&format!(
        "[includeIf \"gitdir:{}/\"]\n\tpath = {include}\n",
        canonical.display()
    ));
    let result = fx.run(&[global, ("HOME", repo_text(&fx, ""))], false);
    fx.assert_refused_unrun(&result, "tracked-home.gitconfig");
}

#[test]
fn network_operations_refuse_a_global_config_file_that_is_tracked() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let file = repo_text(&fx, "/tracked-home.gitconfig");
    let result = fx.run(
        &[("GIT_CONFIG_GLOBAL", file), ("HOME", repo_text(&fx, ""))],
        false,
    );
    fx.assert_refused_unrun(&result, "tracked-home.gitconfig");
}

/// Green pins, not red rows: an absolute program in a tracked include is already refused by
/// the program-value check. The origin rule adds defence in depth for the same shapes.
#[test]
fn pins_absolute_tracked_includes_stay_refused() {
    let mut rows = Vec::new();
    for kind in ["include", "includeif-onbranch", "global-file"] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let file = repo_text(&fx, "/tracked-abs.gitconfig");
        let ambient = match kind {
            "include" => fx.global(&format!("[include]\n\tpath = {file}\n")),
            "includeif-onbranch" => fx.global(&format!(
                "[includeIf \"onbranch:feat/**\"]\n\tpath = {file}\n"
            )),
            _ => ("GIT_CONFIG_GLOBAL", file),
        };
        let result = fx.run(&[ambient], false);
        rows.push((kind.to_owned(), result, fx));
    }
    assert_eq!(rows.len(), 3);
    assert_rows_refused(&rows, "tracked-abs.gitconfig");
}

#[test]
fn control_global_include_of_a_file_outside_the_work_tree_still_applies() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.ssh_wrapper("bin", "sshwrap");
    let included = fx.out.path().join("included.gitconfig");
    fs::write(
        &included,
        format!(
            "[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n",
            wrapper.display()
        ),
    )
    .expect("included config");
    let global = fx.global(&format!("[include]\n\tpath = {}\n", included.display()));
    let result = fx.run(&[global], false);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let seen = fs::read_to_string(fx.marker()).expect("wrapper ran");
    assert!(
        seen.contains("git-upload-pack") && seen.contains("git-receive-pack"),
        "{seen}"
    );
}

// Finding 2: `~` and `$HOME` in a program value.

#[test]
fn network_operations_refuse_a_home_relative_program_in_the_work_tree() {
    let rows = [
        ("~/prog", ""),
        ("$HOME/prog", ""),
        ("${HOME}/prog", ""),
        ("exec ~/prog", ""),
        ("env X=1 $HOME/prog", ""),
        ("$HOME/prog", "/"),
        ("~nobody/prog", ""),
    ];
    assert_eq!(rows.len(), 7, "the table must keep every row");
    let mut ran = Vec::new();
    for (value, home_tail) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let global = fx.global(&format!("[core]\n\tsshCommand = {value}\n"));
        let result = fx.run(&[global, ("HOME", repo_text(&fx, home_tail))], false);
        ran.push((format!("{value} (HOME=repo{home_tail})"), result, fx));
    }
    assert_rows_refused(&ran, "core.sshcommand");
}

#[test]
fn control_home_relative_program_outside_the_work_tree_still_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.ssh_wrapper(".", "sshwrap");
    let global = fx.global("[core]\n\tsshCommand = $HOME/sshwrap\n[ssh]\n\tvariant = simple\n");
    let result = fx.run(&[global], false);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let seen = fs::read_to_string(fx.marker()).expect("wrapper ran");
    assert!(
        seen.contains("git-upload-pack") && seen.contains("git-receive-pack"),
        "{seen}"
    );
}

// Finding 3: PATH.

#[test]
fn network_operations_refuse_a_path_entry_inside_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let result = fx.run(&[path_with(&repo_text(&fx, "/shimssh"))], false);
    fx.assert_refused_unrun(&result, "PATH");
}

#[test]
fn content_commands_do_not_start_a_git_from_a_path_entry_inside_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let result = fx.run(&[path_with(&repo_text(&fx, "/shimgit"))], true);
    fx.assert_refused_unrun(&result, "PATH");
}

/// Relative and empty entries resolve against whatever directory a command runs in. These
/// rows are red on the refusal, not on the marker: head runs network commands from an empty
/// directory already, and the harness cwd is not the work tree.
#[test]
fn refuses_relative_and_empty_path_entries() {
    let base = absolute_path().to_string_lossy().into_owned();
    let rows = [
        ("shimssh", "shimssh".to_owned()),
        (".", ".".to_owned()),
        ("empty entry", String::new()),
    ];
    assert_eq!(rows.len(), 3, "the table must keep every row");
    let mut ran = Vec::new();
    for (name, entry) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let result = fx.run(&[("PATH", format!("{entry}:{base}"))], true);
        ran.push((name.to_owned(), result, fx));
    }
    assert_rows_refused(&ran, "PATH");
}

/// Trailing slashes and symlinks into the tree still name the tree.
#[test]
fn refuses_path_entries_that_spell_the_work_tree_differently() {
    let mut ran = Vec::new();
    for name in ["trailing slash", "symlink into the tree"] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let entry = if name == "trailing slash" {
            repo_text(&fx, "/shimssh/")
        } else {
            let link = fx.out.path().join("link");
            symlink(fx.path(), &link).expect("symlink");
            format!("{}/shimssh", link.display())
        };
        let result = fx.run(&[path_with(&entry)], false);
        ran.push((name.to_owned(), result, fx));
    }
    assert_eq!(ran.len(), 2);
    assert_rows_refused(&ran, "PATH");
}

#[test]
fn control_operator_path_entry_outside_the_work_tree_still_provides_ssh() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.ssh_wrapper("shim", "ssh");
    let global = fx.global("[ssh]\n\tvariant = simple\n");
    let dir = wrapper
        .parent()
        .expect("shim directory")
        .display()
        .to_string();
    let result = fx.run(&[global, path_with(&dir)], false);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let seen = fs::read_to_string(fx.marker()).expect("shim ran");
    assert!(
        seen.contains("git-upload-pack") && seen.contains("git-receive-pack"),
        "{seen}"
    );
}

// Finding 4: more environment variables.

#[test]
fn guard_reads_the_repository_config_even_when_git_config_points_elsewhere() {
    let fx = Fixture::new(FAIL, "f merge=x\n", SSH);
    fx.config("merge.x.driver", "./prog %O %A %B");
    let result = fx.run(&[("GIT_CONFIG", "/dev/null".to_owned())], true);
    fx.assert_refused_unrun(&result, "merge.x.driver");
}

#[test]
fn exec_path_from_the_environment_does_not_reach_a_network_command() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let result = fx.run(&[("GIT_EXEC_PATH", repo_text(&fx, "/execdir"))], true);
    assert!(
        !fx.out.path().join("marker-network").exists(),
        "tracked git-upload-pack ran: {result:?}"
    );
    assert!(matches!(result, Ok(0)), "{result:?}");
}

#[test]
fn scrubbed_variables_do_not_redirect_git() {
    let rows = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];
    assert_eq!(rows.len(), 3, "the table must keep every row");
    let mut failing = Vec::new();
    for name in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let value = match name {
            "GIT_DIR" => {
                let decoy = fx.out.path().join("decoy.git");
                assert!(super::real_git::git(
                    fx.out.path(),
                    &["init", "-q", "--bare", decoy.to_str().expect("utf8")]
                ));
                decoy.display().to_string()
            }
            "GIT_WORK_TREE" => {
                let tree = fx.out.path().join("wt");
                fs::create_dir(&tree).expect("decoy work tree");
                tree.display().to_string()
            }
            _ => fx.out.path().join("idx").display().to_string(),
        };
        let result = fx.run(&[(name, value)], true);
        let pushed = Repo(fx.bare())
            .run(&["rev-parse", "refs/heads/feat/child"])
            .map(|out| out.text.trim().to_owned());
        let moved = fx.head() != fx.old && pushed.as_deref() == Ok(fx.head().as_str());
        if !matches!(result, Ok(0)) || !moved || fx.marker().exists() {
            failing.push(format!("{name}: {result:?}"));
        }
    }
    assert!(
        failing.is_empty(),
        "variable redirected Git:\n{}",
        failing.join("\n")
    );
}

// The origin rule: a setting read from a file inside the work tree is refused whatever its
// value says. This program value never spells a path inside the tree: it joins two halves.

fn split_config(fx: &Fixture) -> std::path::PathBuf {
    let file = fx.path().join("split.gitconfig");
    fs::write(&file, split_program(fx)).expect("config in the tree");
    let exclude = fx.path().join(".git/info/exclude");
    fs::write(exclude, "split.gitconfig\n").expect("exclude");
    file
}

fn split_program(fx: &Fixture) -> String {
    let root = fx
        .path()
        .canonicalize()
        .expect("canonical root")
        .display()
        .to_string();
    let (head, tail) = root.split_at(root.len() / 2);
    format!("[core]\n\tsshCommand = sh -c 'a={head}; b={tail}; exec \"$a$b/prog\"'\n")
}

#[test]
fn network_operations_refuse_any_setting_read_from_a_tracked_global_file() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let file = split_config(&fx);
    let result = fx.run(&[("GIT_CONFIG_GLOBAL", file.display().to_string())], false);
    fx.assert_refused_unrun(&result, "split.gitconfig");
}

#[test]
fn network_operations_refuse_any_setting_from_a_tracked_file_included_by_a_relative_path() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    split_config(&fx);
    let relative = format!(
        "{}{}/split.gitconfig",
        "../".repeat(24),
        fx.path().display().to_string().trim_start_matches('/')
    );
    let global = fx.global(&format!("[include]\n\tpath = {relative}\n"));
    let result = fx.run(&[global], false);
    fx.assert_refused_unrun(&result, "split.gitconfig");
}
