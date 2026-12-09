//! Round 6, decision 1: the untrusted set is every work tree Git reports, the common directory,
//! the top level, and every ancestor of the operator's directory that holds a `.git` entry.
//! Interrogate 1 and 5, security review 5 finding 1.
#![cfg(unix)]

use std::{fs, path::PathBuf};

use crate::scratch::Scratch;

use super::layouts::{clone_settings, path_of, refused_unrun, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path};
use super::real_git::git;
use super::wrappers::{assert_rows, check_served, executable};

const INSIDE: &str = "inside the work tree";

/// The operator environment of a row, made from its fixture.
type Ambient = fn(&Fixture) -> Vec<(&'static str, String)>;

/// The main work tree moves to `other`; `feat/child` is checked out in `<out>/linked`.
pub(super) fn linked(fx: &Fixture) -> PathBuf {
    let main = fx.path();
    assert!(git(&main, &["checkout", "-q", "-b", "other"]));
    let linked = fx.out.path().join("linked");
    let text = linked.display().to_string();
    assert!(git(&main, &["worktree", "add", "-q", &text, "feat/child"]));
    linked
}

#[test]
fn a_linked_worktree_include_of_the_main_tree_never_runs() {
    let body = "printf '%s' \"$GH_TOKEN\" > \"$0.token\"\nexit 1\n";
    let fx = Fixture::new(body, NO_ATTRIBUTES, SSH);
    let linked = linked(&fx);
    fx.config("include.path", "../tracked-abs.gitconfig");
    let args = ["-C", linked.to_str().expect("utf8"), "ls-remote", "origin"];
    fx.assert_fires(&absolute_path().to_string_lossy(), "git", &args);
    fs::remove_file(fx.path().join("prog.token")).ok();
    let ambient = [("GH_TOKEN", "ghp_operator_secret".to_owned())];
    let result = fx.run_from(&linked, &ambient);
    report("linked include", &result);
    let token = fs::read_to_string(fx.path().join("prog.token")).ok();
    // Round 9: the include names no `user.*`, so it is read for nothing else and the run is
    // served; the tracked program it names never starts.
    let outcome = check_served(&fx, &result)
        .and_then(|()| token.map_or(Ok(()), |seen| Err(format!("token seen: {seen}"))));
    assert_rows(vec![("linked include".to_owned(), outcome)]);
}

/// One variable naming the main work tree or the common directory, from the linked worktree.
fn from_linked(row: &str, value: impl Fn(&Fixture) -> (&'static str, String), parts: &[&str]) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let linked = linked(&fx);
    let (name, value) = value(&fx);
    let result = fx.run_from(&linked, &[(name, value)]);
    report(row, &result);
    assert_rows(vec![(row.to_owned(), refused_unrun(&fx, &result, parts))]);
}

#[test]
fn a_ca_file_in_the_main_worktree_is_refused_from_a_linked_one() {
    let value = |fx: &Fixture| ("GIT_SSL_CAINFO", fx.tracked_prog());
    from_linked(
        "GIT_SSL_CAINFO in the main tree",
        value,
        &["GIT_SSL_CAINFO", INSIDE],
    );
}

#[test]
fn a_ca_file_in_the_common_dir_is_refused_from_a_linked_one() {
    let value = |fx: &Fixture| {
        let ca = fx.path().join(".git/ca.pem");
        fs::write(&ca, "x\n").expect("ca");
        ("SSL_CERT_FILE", ca.display().to_string())
    };
    from_linked(
        "SSL_CERT_FILE in the common dir",
        value,
        &["SSL_CERT_FILE", INSIDE],
    );
}

#[test]
fn tmpdir_in_the_main_worktree_is_refused_from_a_linked_one() {
    let value = |fx: &Fixture| {
        let tmp = fx.path().join("tmp");
        fs::create_dir_all(&tmp).expect("tmp");
        ("TMPDIR", tmp.display().to_string())
    };
    from_linked("TMPDIR in the main tree", value, &["TMPDIR", INSIDE]);
}

#[test]
fn path_git_in_the_main_worktree_is_refused_from_a_linked_one() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let shim = fx.path().join("shimgit");
    fx.assert_fires(&path_of(&[&shim]), "git", &["--version"]);
    let value = |fx: &Fixture| ("PATH", path_of(&[&fx.path().join("shimgit")]));
    from_linked("PATH git in the main tree", value, &["PATH entry", INSIDE]);
}

#[test]
fn linked_worktree_twins_are_served() {
    let rows: [(&str, Ambient); 3] = [
        ("GIT_SSL_CAINFO outside", |fx| {
            let ca = fx.out.path().join("ca.pem");
            fs::write(&ca, "x\n").expect("ca");
            vec![("GIT_SSL_CAINFO", ca.display().to_string())]
        }),
        ("TMPDIR outside", |fx| {
            let tmp = fx.out.path().join("tmp");
            fs::create_dir_all(&tmp).expect("tmp");
            let ambient = vec![("TMPDIR", tmp.display().to_string())];
            ambient
        }),
        ("PATH outside", |fx| {
            let bin = fx.out.path().join("empty-bin");
            fs::create_dir_all(&bin).expect("bin");
            let ambient = vec![("PATH", path_of(&[&bin]))];
            ambient
        }),
    ];
    let mut outcomes = Vec::new();
    for (row, ambient) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let linked = linked(&fx);
        let result = fx.run_from(&linked, &ambient(&fx));
        report(row, &result);
        outcomes.push((row.to_owned(), check_served(&fx, &result)));
    }
    assert_rows(outcomes);
}

// Interrogate 5: an empty `.git` below the work tree is not where Git stops.

#[test]
fn an_empty_dot_git_below_the_work_tree_does_not_move_the_guard() {
    let mut outcomes = Vec::new();
    for dir in [true, false] {
        let row = format!("empty .git, directory={dir}");
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let sub = fx.path().join("sub");
        fs::create_dir_all(&sub).expect("sub");
        if dir {
            fs::create_dir(sub.join(".git")).expect("empty .git");
        } else {
            fs::write(sub.join(".git"), "").expect("empty .git file");
        }
        let path = path_of(&[&fx.path().join("shimgit")]);
        fx.assert_fires(&path, "git", &["--version"]);
        let ambient = [("PATH", path), ("GH_TOKEN", "x".to_owned())];
        let result = fx.run_from(&sub, &ambient);
        report(&row, &result);
        // An empty `.git` directory is a Git directory, and `C` above it is a root, so the
        // `PATH` entry is refused. An empty `.git` file is a pointer that points nowhere: it is
        // refused as such, naming the file, before `PATH` is read.
        let parts: &[&str] = if dir {
            &["PATH entry", INSIDE]
        } else {
            &["sub/.git"]
        };
        outcomes.push((row, refused_unrun(&fx, &result, parts)));
    }
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let sub = fx.path().join("sub");
    fs::create_dir_all(&sub).expect("sub");
    let result = fx.run_from(&sub, &[]);
    report("plain subdirectory", &result);
    outcomes.push(("plain subdirectory".to_owned(), check_served(&fx, &result)));
    assert_rows(outcomes);
}

// Security review 5, finding 1, and the Codex P2 thread: an enclosing checkout.

#[derive(Clone, Copy, Debug)]
pub(super) enum Enclosing {
    Repository,
    Submodule,
    EmptyDir,
    BrokenFile,
}

/// `<super>/sub`, a clone of the fixture (or a submodule) inside an enclosing directory whose
/// `bin/git` writes the fixture's marker.
pub(super) fn enclosed(fx: &Fixture, holder: &Scratch, kind: Enclosing) -> (PathBuf, PathBuf) {
    let top = holder.path().join("super");
    let bin = top.join("bin");
    let shim = format!(
        "#!/bin/sh\nprintf ran >> '{}'\nexit 1\n",
        fx.marker().display()
    );
    executable(&bin.join("git"), &shim);
    executable(&bin.join("gh"), &shim);
    let sub = top.join("sub");
    match kind {
        Enclosing::Repository | Enclosing::Submodule => {
            assert!(git(&top, &["init", "-q", "-b", "main"]));
            assert!(git(&top, &["add", "bin"]));
            assert!(git(
                &top,
                &[
                    "-c",
                    "user.email=s@e",
                    "-c",
                    "user.name=S",
                    "commit",
                    "-qm",
                    "tools"
                ]
            ));
        }
        Enclosing::EmptyDir => fs::create_dir(top.join(".git")).expect("empty .git"),
        Enclosing::BrokenFile => {
            fs::write(top.join(".git"), "gitdir: /nonexistent\n").expect(".git file");
        }
    }
    if matches!(kind, Enclosing::Submodule) {
        let from = fx.path().display().to_string();
        let add = [
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            "-q",
            &from,
            "sub",
        ];
        assert!(git(&top, &add));
        clone_settings(&sub);
    } else {
        fx.clone_into(&sub);
    }
    (sub, bin)
}

const LAYOUTS: [Enclosing; 4] = [
    Enclosing::Repository,
    Enclosing::Submodule,
    Enclosing::EmptyDir,
    Enclosing::BrokenFile,
];

#[test]
fn an_enclosing_checkout_is_guarded() {
    let mut outcomes = Vec::new();
    for kind in LAYOUTS {
        let row = format!("{kind:?}");
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let holder = Scratch::new("enclosing").expect("holder");
        let (sub, bin) = enclosed(&fx, &holder, kind);
        let path = path_of(&[&bin]);
        fx.assert_fires(&path, "git", &["--version"]);
        let ambient = vec![("PATH", path)];
        let result = fx.run_from(&sub, &ambient);
        report(&row, &result);
        outcomes.push((row, refused_unrun(&fx, &result, &["PATH entry", INSIDE])));
    }
    assert_rows(outcomes);
}

#[test]
fn nesting_alone_is_not_refused() {
    let mut outcomes = Vec::new();
    for kind in LAYOUTS {
        let row = format!("{kind:?} twin");
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let holder = Scratch::new("enclosing").expect("holder");
        let (sub, _) = enclosed(&fx, &holder, kind);
        let result = fx.run_from(&sub, &[]);
        report(&row, &result);
        outcomes.push((row, check_served(&fx, &result)));
    }
    assert_rows(outcomes);
}

// Test review amendment 17: `GIT_DIR` and `GIT_WORK_TREE` in the operator environment never
// choose the repository Git reads. Guards: green at 4d7f38b.

#[test]
fn git_dir_and_work_tree_from_the_environment_choose_nothing() {
    let mut outcomes = Vec::new();
    for name in ["GIT_DIR", "GIT_WORK_TREE"] {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let other = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let value = if name == "GIT_DIR" {
            other.config("core.sshCommand", &other.tracked_prog());
            other.path().join(".git")
        } else {
            fx.config("core.fsmonitor", &fx.tracked_prog());
            other.path()
        };
        let value = value.display().to_string();
        let (planted, args) = if name == "GIT_DIR" {
            (&other, ["ls-remote", "origin"])
        } else {
            (&fx, ["status", "--short"])
        };
        let control = std::process::Command::new("git")
            .env_clear()
            .env("PATH", absolute_path())
            .env(name, &value)
            .args(args)
            .current_dir(fx.path())
            .output();
        assert!(
            planted.marker().exists(),
            "{name} control ran nothing: {control:?}"
        );
        fs::remove_file(planted.marker()).expect("clear");
        let ambient = vec![(name, value)];
        let result = fx.run(&ambient);
        report(name, &result);
        let ran = planted.marker().exists();
        let outcome = check_served(&fx, &result).and_then(|()| {
            (!ran)
                .then_some(())
                .ok_or_else(|| "the plant ran".to_owned())
        });
        outcomes.push((name.to_owned(), outcome));
    }
    assert_rows(outcomes);
}
