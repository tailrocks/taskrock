//! Round 5: the restack never writes the operator's repository or work tree, whatever is in it,
//! and leaves nothing behind in `TMPDIR`. These setups are the ones the removed work-tree guards
//! protected.
#![cfg(unix)]

use std::{
    fs,
    os::unix::fs::symlink,
    path::{Path, PathBuf},
};

use crate::{error::Error, scratch::Scratch};

use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES, SSH, commit, rev};
use super::real_git::{Repo, git};
use super::wrappers::{
    assert_rows, check_served, executable, logging_ssh, pushed_by, served, ssh_config,
};

/// HEAD, the refs, the index flags, the status and the bytes of every watched file.
fn snapshot(fx: &Fixture, watched: &[PathBuf]) -> Vec<String> {
    let repo = Repo(fx.path());
    let mut state: Vec<String> = [
        &["symbolic-ref", "-q", "HEAD"][..],
        &["rev-parse", "HEAD"],
        &["for-each-ref", "--format=%(refname) %(objectname)"],
        &["ls-files", "-v", "--stage"],
        &[
            "status",
            "--porcelain=v1",
            "--ignored",
            "--untracked-files=all",
        ],
    ]
    .iter()
    .map(|args| {
        repo.run(args)
            .map_or_else(|_| String::new(), |out| out.text)
    })
    .collect();
    for file in watched {
        let bytes = fs::read(file).map_or_else(|error| error.to_string(), |b| format!("{b:?}"));
        state.push(format!("{}: {bytes}", file.display()));
    }
    state
}

fn exclude(fx: &Fixture, pattern: &str) {
    let path = fx.path().join(".git/info/exclude");
    let mut text = fs::read_to_string(&path).unwrap_or_default();
    text.push_str(pattern);
    text.push('\n');
    fs::write(path, text).expect("exclude");
}

/// Plant an ignored file `name` holding local data, and watch it.
fn ignored(fx: &mut Fixture, name: &str) -> Vec<PathBuf> {
    exclude(fx, name);
    let file = fx.path().join(name);
    executable(&file, "local data\n");
    vec![file]
}

fn index_flag(fx: &mut Fixture, flag: &str, file: &str) -> Vec<PathBuf> {
    assert!(git(&fx.path(), &["update-index", flag, file]));
    fs::write(fx.path().join(file), "local edit\n").expect("edit");
    vec![fx.path().join(file)]
}

/// The pull request adds a submodule, which the operator has edited.
fn dirty_submodule(fx: &mut Fixture) -> Vec<PathBuf> {
    let (root, sub) = (fx.path(), fx.path().join("sub"));
    fs::create_dir_all(&sub).expect("submodule");
    assert!(git(&sub, &["init", "-q"]));
    assert!(git(&sub, &["config", "user.email", "t@example.com"]));
    assert!(git(&sub, &["config", "user.name", "T"]));
    fs::write(sub.join("x"), "x\n").expect("submodule file");
    commit(&sub, &["x"], "sub");
    commit(&root, &["sub"], "add the submodule");
    publish(fx, None);
    fs::write(sub.join("x"), "dirty\n").expect("dirty");
    vec![sub.join("x")]
}

/// Push `feat/child` (and `main` when given) to the bare origin and take the new head.
fn publish(fx: &mut Fixture, base: Option<String>) {
    fx.old = rev(&fx.path());
    let remote = fx.bare().display().to_string();
    let refs = ["main:main", "feat/child:feat/child"];
    let mut args = vec!["push", "-q", "-f", remote.as_str()];
    args.extend(&refs[usize::from(base.is_none())..]);
    assert!(git(&fx.path(), &args));
    if let Some(base) = base {
        fx.base = base;
    }
}

/// A new history: `main` gains `base`, the pull request commits `pr` on it, and `main` moves
/// on with the change `main` stages.
fn history(fx: &mut Fixture, base: &[(&str, &str)], pr: &[(&str, &str)], main: impl Fn(&Path)) {
    let root = fx.path();
    assert!(git(&root, &["checkout", "-q", "main"]));
    let write = |files: &[(&str, &str)], message: &str| {
        for (n, t) in files {
            executable(&root.join(n), t);
        }
        commit(
            &root,
            &files.iter().map(|(n, _)| *n).collect::<Vec<_>>(),
            message,
        );
    };
    write(base, "base");
    let base = rev(&root);
    main(&root);
    assert!(git(&root, &["commit", "-qm", "main moves on"]));
    assert!(git(&root, &["checkout", "-qB", "feat/child", &base]));
    write(pr, "pull request");
    publish(fx, Some(base));
}

fn directory_rename(fx: &mut Fixture) -> Vec<PathBuf> {
    let base = [("d/a", "a\n"), ("d/b", "b\n")];
    history(fx, &base, &[("d/new", "new\n")], |root| {
        assert!(git(root, &["mv", "d", "e"]));
    });
    ignored(fx, "e/new")
}

/// The default branch turns `dir` into a link to a directory outside; the pull request edits a
/// file under it.
fn symlink_escape(fx: &mut Fixture) -> Vec<PathBuf> {
    let outside = fx.out.path().join("outside");
    executable(&outside.join("file"), "outside\n");
    history(fx, &[("dir/file", "a\n")], &[("dir/file", "b\n")], |root| {
        assert!(git(root, &["rm", "-rq", "dir"]));
        symlink(&outside, root.join("dir")).expect("symlink");
        assert!(git(root, &["add", "dir"]));
    });
    vec![outside.join("file")]
}

type Plant = fn(&mut Fixture) -> Vec<PathBuf>;

#[test]
fn operator_repository_is_never_written() {
    let rows: [(&str, Plant, bool); 8] = [
        (
            "ignored file at a changed path",
            |fx| ignored(fx, "t"),
            true,
        ),
        ("ignored conflict side", |fx| ignored(fx, "t~HEAD"), true),
        (
            "assume-unchanged edit",
            |fx| index_flag(fx, "--assume-unchanged", "f"),
            true,
        ),
        (
            "skip-worktree edit",
            |fx| index_flag(fx, "--skip-worktree", "prog"),
            true,
        ),
        ("dirty submodule", dirty_submodule, true),
        ("case-variant ignored name", |fx| ignored(fx, "T"), true),
        ("directory-rename destination", directory_rename, true),
        ("symlink to a directory outside", symlink_escape, false),
    ];
    let outcomes = rows.iter().map(|(name, plant, pushes)| {
        let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let ambient = served(&fx);
        let watched = plant(&mut fx);
        let before = snapshot(&fx, &watched);
        let result = fx.run(&ambient, false);
        let after = snapshot(&fx, &watched);
        let outcome = if before != after {
            Err(format!("written: {before:?} -> {after:?}"))
        } else if *pushes {
            check_served(&fx, &result)
        } else {
            match result {
                Ok(0) => pushed_by(&fx, COMMITTER),
                Err(Error::Refused(_)) => Ok(()),
                other => Err(format!("{other:?}")),
            }
        };
        ((*name).to_owned(), outcome)
    });
    assert_rows(outcomes.collect());
}

#[test]
fn private_repository_is_removed() {
    let tmp = Scratch::new("restack-tmpdir").expect("tmp");
    let tmpdir = ("TMPDIR", tmp.path().display().to_string());
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let listing = fx.out.path().join("tmp.log");
    let prelude = format!("ls \"$TMPDIR\" >> '{}'", listing.display());
    let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", &prelude);
    let ambient = [ssh_config(&fx, &ssh.display().to_string()), tmpdir.clone()];
    check_served(&fx, &fx.run(&ambient, false)).expect("served");
    let seen = fs::read_to_string(&listing).unwrap_or_default();
    assert!(
        seen.contains("restack-private"),
        "not made in TMPDIR: {seen}"
    );
    let left = || fs::read_dir(tmp.path()).expect("tmp").count();
    assert_eq!(left(), 0, "left behind after a push");

    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let result = fx.run_redirected(&[tmpdir], Some("git://127.0.0.1:1/o/r"));
    assert!(matches!(result, Err(Error::Refused(_))), "{result:?}");
    assert_eq!(left(), 0, "left behind after a refusal");
}

// Round 6, decision 7 (security review 5, finding 4): the empty directory, the private
// repository's folder and its work tree are owner-only under the default umask.

#[test]
fn private_and_empty_directories_are_owner_only() {
    let tmp = Scratch::new("restack-modes").expect("tmp");
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let modes = fx.out.path().join("modes.log");
    let prelude = format!(
        "for d in \"$PWD\" \"$TMPDIR\"/taskrock-restack-* \"$TMPDIR\"/taskrock-restack-*/repo; do \
         [ -d \"$d\" ] && ls -ld \"$d\" >> '{}'; done",
        modes.display()
    );
    let ssh = logging_ssh(&fx, "bin", "ssh-wrap", "#!/bin/sh", &prelude);
    let ambient = [
        ssh_config(&fx, &ssh.display().to_string()),
        ("TMPDIR", tmp.path().display().to_string()),
    ];
    let result = fx.run(&ambient, false);
    eprintln!("ROW modes: {result:?}");
    check_served(&fx, &result).expect("served");
    let seen = fs::read_to_string(&modes).unwrap_or_default();
    eprintln!("ROW modes seen:\n{seen}");
    assert!(
        seen.contains("restack-empty"),
        "no empty directory listed: {seen}"
    );
    assert!(
        seen.contains("restack-private"),
        "no private folder listed: {seen}"
    );
    assert!(
        seen.lines().any(|line| line.ends_with("/repo")),
        "no repo listed: {seen}"
    );
    let open: Vec<&str> = seen
        .lines()
        .filter(|line| !line.starts_with("drwx------"))
        .collect();
    assert!(open.is_empty(), "not owner-only:\n{}", open.join("\n"));
}
