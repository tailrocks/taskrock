//! Layouts and settings that must be served. Restack reads no config for roots (round 9,
//! decision 1), so no ordinary setting or layout can be refused for its shape: a relative plain
//! `core.worktree`, a plain `worktreeConfig`, a linked worktree whose common config names a
//! plain work tree, a submodule whose Git directory `absorbgitdirs` put in `.git/modules`,
//! keywords in quoted subsections and values, ordinary settings that merely hold a keyword
//! (O1), a worktree made with `--relative-paths` (O2), the `.bare` layout (O3) and a bare
//! repository kept as `.git` (O4).
#![cfg(unix)]

use std::{fs, path::PathBuf};

use super::http_remote::{DERIVED, Mode, Run, Server, served_by};
use super::ignored_settings::check;
use super::layouts::{bare_layout, clone_settings, global_identity, report};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::roots::linked;
use super::wrappers::assert_rows;

fn served(fx: &Fixture, name: &str, cwd: PathBuf) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    (name.to_owned(), check(fx, &server, &result, None))
}

#[test]
fn c3_a_relative_plain_core_worktree_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fs::create_dir_all(fx.path().join("sub")).expect("sub");
    let config = fx.path().join(".git/config");
    let mut text = fs::read_to_string(&config).expect("config");
    text.push_str("[core]\n\tworktree = ../sub\n");
    fs::write(&config, text).expect("relative worktree");
    assert_rows(vec![served(&fx, "C3 worktree = ../sub", fx.path())]);
}

#[test]
fn c4_a_plain_worktree_config_extension_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.config("extensions.worktreeConfig", "true");
    assert_rows(vec![served(&fx, "C4 worktreeConfig = true", fx.path())]);
}

#[test]
fn cb2_a_linked_worktree_with_a_plain_common_worktree_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let tree = linked(&fx);
    fx.config("core.worktree", &fx.path().display().to_string());
    assert_rows(vec![served(
        &fx,
        "CB2 linked, common worktree = <main>",
        tree,
    )]);
}

/// CB3: `<repo>/sub` is a submodule clone of the fixture; its Git directory is
/// `.git/modules/sub` with `worktree = ../../../sub`.
#[test]
fn cb3_an_absorbed_submodule_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let from = fx.path().display().to_string();
    let args = [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        "-q",
        &from,
        "sub",
    ];
    assert!(git(&fx.path(), &args), "submodule add");
    let sub = fx.path().join("sub");
    let config = fs::read_to_string(fx.path().join(".git/modules/sub/config")).expect("config");
    assert!(
        config.contains("worktree = ../../../sub"),
        "control: {config}"
    );
    clone_settings(&sub);
    assert_rows(vec![served(
        &fx,
        "CB3 absorbed submodule, run from it",
        sub,
    )]);
}

/// Round-8 follow-up: a keyword in a quoted subsection or a value is not a key. Branches named
/// `worktree-x`, `include-y` and `barely` are served.
#[test]
fn k1_branch_names_with_keywords_are_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    for branch in ["worktree-x", "include-y", "barely"] {
        fx.config(&format!("branch.{branch}.remote"), "origin");
        fx.config(
            &format!("branch.{branch}.merge"),
            &format!("refs/heads/{branch}"),
        );
    }
    assert_rows(vec![served(
        &fx,
        "K1 branches worktree-x, include-y, barely",
        fx.path(),
    )]);
}

/// A value continued onto a line that reads like a key is still the value: Git reads no key
/// there, so it is served.
#[test]
fn k2_a_continued_value_is_not_a_key() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let config = fx.path().join(".git/config");
    let mut text = fs::read_to_string(&config).expect("config");
    text.push_str("[alias]\n\tshow-tree = !echo \\\n\tWorkTree = elsewhere\n");
    fs::write(&config, text).expect("continued value");
    let shown = std::process::Command::new("git")
        .current_dir(fx.path())
        .args(["config", "alias.show-tree"])
        .output()
        .expect("git config");
    let shown = String::from_utf8_lossy(&shown.stdout);
    assert!(shown.contains("WorkTree"), "control: Git reads {shown:?}");
    assert_rows(vec![served(&fx, "K2 continued value", fx.path())]);
}

/// O1: settings and comments that hold a keyword but are no work-tree, bare or include setting,
/// each beside a control that has none of them.
#[test]
fn o1_ordinary_configs_are_served() {
    let control = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let mut rows = vec![served(&control, "O1 control, none of them", control.path())];
    let settings = [
        ("extensions.relativeWorktrees", "true"),
        ("worktree.guessRemote", "true"),
        ("gc.worktreePruneExpire", "now"),
        ("alias.barebones", "status"),
        ("extensions.worktreeconfig", "true"),
    ];
    for (key, value) in settings {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        if key.starts_with("extensions.relative") {
            fx.config("core.repositoryformatversion", "1");
        }
        fx.config(key, value);
        if key == "extensions.relativeWorktrees" && !git_at_least(2, 48) {
            rows.push(unknown_extension(&fx, key));
        } else {
            rows.push(served(&fx, &format!("O1 {key}"), fx.path()));
        }
    }
    for comment in ["# worktree notes", "; bare minimum", "# include the docs"] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let config = fx.path().join(".git/config");
        let mut text = fs::read_to_string(&config).expect("config");
        text.push_str(comment);
        text.push('\n');
        fs::write(&config, text).expect("comment");
        rows.push(served(&fx, &format!("O1 comment {comment}"), fx.path()));
    }
    assert_rows(rows);
}

/// A Git older than 2.48 does not know `extensions.relativeWorktrees` and refuses a repository
/// that sets it, so restack refuses with nothing sent or pushed.
fn unknown_extension(fx: &Fixture, key: &str) -> (String, Result<(), String>) {
    let name = format!("O1 {key} on a Git that does not know it");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(fx);
    report(&name, &result);
    let outcome = match &result {
        Err(crate::error::Error::Refused(_)) if server.requests().is_empty() => Ok(()),
        other => Err(format!(
            "wanted a refusal with nothing sent; got {other:?}, {} requests",
            server.requests().len()
        )),
    };
    (name, outcome)
}

/// Whether the Git on `PATH` is at least `major.minor`.
fn git_at_least(major: u32, minor: u32) -> bool {
    let out = std::process::Command::new("git").arg("--version").output();
    let text = out.map(|out| String::from_utf8_lossy(&out.stdout).into_owned());
    let version = text.unwrap_or_default();
    let mut numbers = version
        .split_whitespace()
        .nth(2)
        .unwrap_or("0.0")
        .split('.')
        .filter_map(|part| part.parse::<u32>().ok());
    let (have_major, have_minor) = (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0));
    (have_major, have_minor) >= (major, minor)
}

/// O2: `git worktree add --relative-paths` (Git 2.48) writes relative pointers and sets
/// `extensions.relativeWorktrees`. Needs Git 2.48 or later: it prints SKIP on an older one, and
/// the CI runner in `.velnor/rust-ci.toml` (`ubuntu-26.04`) must ship a Git at least that new.
#[test]
fn o2_a_worktree_made_with_relative_paths_is_served() {
    if !git_at_least(2, 48) {
        eprintln!("SKIP O2: git is older than 2.48 and has no --relative-paths");
        return;
    }
    let mut rows = Vec::new();
    for (name, from_linked) in [
        ("O2 from the linked tree", true),
        ("O2 from the main tree", false),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let main = fx.path();
        assert!(git(&main, &["checkout", "-q", "-b", "other"]));
        let tree = fx.out.path().join("linked");
        let text = tree.display().to_string();
        assert!(git(
            &main,
            &[
                "worktree",
                "add",
                "-q",
                "--relative-paths",
                &text,
                "feat/child"
            ]
        ));
        let pointer = fs::read_to_string(tree.join(".git")).expect("pointer");
        assert!(
            !pointer.contains(&fx.out.path().display().to_string()),
            "control: {pointer}"
        );
        let cwd = if from_linked { tree } else { main };
        rows.push(served(&fx, name, cwd));
    }
    assert_rows(rows);
}

/// O3: a `.bare` clone with a `.git` pointer file and worktrees beside it, run from a worktree
/// and from the pointer's directory; and a sibling `proj.git` bare clone with its worktree inside
/// it. The identity is the operator's global one, so no committed file supplies it.
#[test]
fn o3_the_bare_pointer_layout_is_served() {
    let mut rows = Vec::new();
    for (name, from_feat) in [
        ("O3 .bare, from proj/feat", true),
        ("O3 .bare, from proj", false),
    ] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let (proj, feat) = bare_layout(&fx);
        let identity = global_identity(&fx, "g@example.com");
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![identity],
            server: Some(&server),
            cwd: Some(if from_feat { feat } else { proj }),
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        rows.push((
            name.to_owned(),
            served_by(&fx, &server, &result, "g@example.com"),
        ));
    }
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let bare = fx.out.path().join("proj.git");
    let (from, to) = (fx.path().display().to_string(), bare.display().to_string());
    assert!(git(fx.out.path(), &["clone", "-q", "--bare", &from, &to]));
    assert!(git(&bare, &["worktree", "add", "-q", "feat", "feat/child"]));
    let identity = global_identity(&fx, "g@example.com");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![identity],
        server: Some(&server),
        cwd: Some(bare.join("feat")),
        ..Run::default()
    }
    .go(&fx);
    report("O3 control proj.git/feat", &result);
    rows.push((
        "O3 control proj.git/feat".to_owned(),
        served_by(&fx, &server, &result, "g@example.com"),
    ));
    assert_rows(rows);
}

/// O4: an operator's `b1/.git` that is itself a bare clone (`core.bare = true`), run from `b1`.
/// Git calls it a bare repository; restack names the work tree itself, so it is served and
/// pushed by the committer that repository names.
#[test]
fn o4_a_bare_repository_kept_as_dot_git_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let b1 = fx.out.path().join("b1");
    fs::create_dir_all(&b1).expect("b1");
    let dir = b1.join(".git");
    let (from, to) = (fx.path().display().to_string(), dir.display().to_string());
    assert!(git(&b1, &["clone", "-q", "--bare", &from, &to]));
    for (key, value) in [
        ("remote.origin.url", DERIVED),
        ("user.email", COMMITTER),
        ("user.name", "T"),
    ] {
        assert!(git(&dir, &["config", key, value]));
    }
    let bare = std::process::Command::new("git")
        .args(["--git-dir"])
        .arg(&dir)
        .args(["config", "core.bare"])
        .output()
        .expect("git config");
    assert_eq!(
        String::from_utf8_lossy(&bare.stdout).trim(),
        "true",
        "control: not bare"
    );
    assert_rows(vec![served(&fx, "O4 b1/.git is a bare clone", b1)]);
}
