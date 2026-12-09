//! Round 9, decision 1 and the trust boundary: restack never reads the repository's config to
//! learn a root, so no spelling of `core.worktree`, `core.bare` or an include can change what it
//! does. Every Git call it makes names the repository (`--git-dir`, `--work-tree`), so a
//! directory that only the config names is never the work tree, and an operator program there
//! is the operator's own (round-8 decision 1 is reversed on purpose).
//!
//! Each spelling is shown live first with plain Git (it names the hostile directory), then run
//! three ways: served from a clean `PATH` (H1), refused when `PATH` starts in the work tree
//! (H2), and served with the operator's own `git` in the named directory (H3).
#![cfg(unix)]

use std::{fs, path::Path};

use super::hostile_spellings::{Live, Row, SPELLINGS, Spelling, control_row, row};
use super::http_remote::{DERIVED, Mode, Run, Server, served_by};
use super::layouts::{calls, logging_git, path_of, refused_with, report};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::{git, isolated};
use super::wrappers::{assert_rows, executable};

fn dir_is_empty(dir: &Path) -> bool {
    holds_only(dir, &[])
}

/// Whether `dir` holds nothing but the entries named in `allowed`.
fn holds_only(dir: &Path, allowed: &[&str]) -> bool {
    fs::read_dir(dir).is_ok_and(|entries| {
        entries
            .filter_map(Result::ok)
            .all(|entry| allowed.iter().any(|name| entry.file_name() == *name))
    })
}

/// How many tests share the spellings of H1: each runs a real restack per spelling, so one test
/// for all of them outlasts the nextest timeout.
const H1_CHUNKS: usize = 6;

/// The spellings of chunk `chunk` (and the control, in chunk 0), served from a clean `PATH` with
/// a logging `git` outside every root, while the operator's environment names the hostile
/// directory as `GIT_DIR`, `GIT_WORK_TREE` and `GIT_COMMON_DIR`. The pushed commit is in the
/// operator's repository with its committer.
fn h1_chunk(chunk: usize) {
    let mut rows = Vec::new();
    let controls = [("control no spelling", None)]
        .into_iter()
        .filter(|_| chunk == 0);
    let spellings = SPELLINGS
        .iter()
        .filter(|spelling| spelling.2 != Live::Broken)
        .enumerate()
        .filter(|(index, _)| index % H1_CHUNKS == chunk)
        .map(|(_, spelling)| (spelling.0, Some(spelling)));
    for (name, spelling) in controls.chain(spellings) {
        let Row { fx, hostile, cwd } = spelling.map_or_else(control_row, row);
        let (bin, log) = logging_git(&fx, "okbin", "");
        let server = Server::start(fx.out.path(), Mode::Open);
        let named = hostile.display().to_string();
        let result = Run {
            ambient: vec![
                ("PATH", path_of(&[&bin])),
                ("GIT_DIR", named.clone()),
                ("GIT_WORK_TREE", named.clone()),
                ("GIT_COMMON_DIR", named),
            ],
            server: Some(&server),
            cwd: Some(cwd),
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        let outcome = served_by(&fx, &server, &result, COMMITTER).and_then(|()| {
            if calls(&log).is_empty() {
                Err("the logging git ran nothing".to_owned())
            } else if !dir_is_empty(&hostile) {
                Err("the hostile directory was written".to_owned())
            } else {
                Ok(())
            }
        });
        rows.push((name.to_owned(), outcome));
    }
    assert_rows(rows);
}

#[test]
fn h1a_every_spelling_is_served() {
    h1_chunk(0);
}

#[test]
fn h1b_every_spelling_is_served() {
    h1_chunk(1);
}

#[test]
fn h1c_every_spelling_is_served() {
    h1_chunk(2);
}

#[test]
fn h1d_every_spelling_is_served() {
    h1_chunk(3);
}

#[test]
fn h1e_every_spelling_is_served() {
    h1_chunk(4);
}

#[test]
fn h1f_every_spelling_is_served() {
    h1_chunk(5);
}

/// A config Git itself cannot read is refused naming the identity, which Git then cannot give,
/// before anything is pushed. It is not a way to learn a root.
#[test]
fn h1b_a_config_git_cannot_read_is_refused() {
    let mut rows = Vec::new();
    for spelling in SPELLINGS
        .iter()
        .filter(|spelling| spelling.2 == Live::Broken)
    {
        let Row { fx, cwd, .. } = row(spelling);
        let (bin, log) = logging_git(&fx, "okbin", "");
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![("PATH", path_of(&[&bin]))],
            server: Some(&server),
            cwd: Some(cwd),
            ..Run::default()
        }
        .go(&fx);
        report(spelling.0, &result);
        let outcome = match &result {
            Err(crate::error::Error::Refused(text))
                if text.to_lowercase().contains("identity")
                    && server.requests().is_empty()
                    && fx.pushed() == fx.old
                    && !fx.marker().exists() =>
            {
                Ok(())
            }
            other => Err(format!(
                "wanted a refusal naming the identity with nothing pushed; got {other:?}, \
                 {} requests, {} calls",
                server.requests().len(),
                calls(&log).len()
            )),
        };
        rows.push((spelling.0.to_owned(), outcome));
    }
    assert_rows(rows);
}

/// The calls that read the operator's repository name it with `--git-dir` and `--work-tree`
/// and never with `-C`, whatever the config says.
#[test]
fn h1_anchor_every_read_of_the_repository_names_it() {
    let anchor = SPELLINGS
        .iter()
        .find(|spelling| spelling.0.starts_with("A3 "))
        .expect("the A3 spelling");
    let Row { fx, cwd, .. } = row(anchor);
    let (bin, log) = logging_git(&fx, "okbin", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        cwd: Some(cwd.clone()),
        ..Run::default()
    }
    .go(&fx);
    report("A3 anchor", &result);
    let tree = cwd.canonicalize().expect("tree").display().to_string();
    let git_dir = format!("{tree}/.git");
    let want = format!("--git-dir={git_dir} --work-tree={tree} ");
    let all = calls(&log);
    let named = all.iter().filter(|call| call.starts_with(&want)).count();
    let with_c = all
        .iter()
        .filter(|call| call.split(' ').any(|arg| arg == "-C"))
        .count();
    eprintln!("ROW   calls={} named={named} with -C={with_c}", all.len());
    let mut rows = vec![(
        "A3 served".to_owned(),
        served_by(&fx, &server, &result, COMMITTER),
    )];
    rows.push((
        "A3 reads name the repository".to_owned(),
        (named >= 2)
            .then_some(())
            .ok_or_else(|| format!("wanted calls starting {want:?}; calls: {all:?}")),
    ));
    rows.push((
        "A3 no -C".to_owned(),
        (with_c == 0)
            .then_some(())
            .ok_or_else(|| format!("{with_c} calls hold -C: {all:?}")),
    ));
    assert_rows(rows);
}

/// Every spelling, with `PATH` starting at a tracked `git` and `gh` in the work tree: refused
/// before anything runs. That entry is inside a root whatever the config says.
#[test]
fn h2_a_tracked_git_in_the_tree_never_runs() {
    let mut rows = Vec::new();
    let controls = [("control no spelling", None)];
    let spellings = SPELLINGS
        .iter()
        .map(|spelling| (spelling.0, Some(spelling)));
    for (name, spelling) in controls.into_iter().chain(spellings) {
        let Row { fx, cwd, .. } = spelling.map_or_else(control_row, row);
        let bin = fx.path().join("bin");
        let (bin_dir, log) = logging_git(&fx, &bin.display().to_string(), "");
        executable(
            &bin_dir.join("gh"),
            &format!("#!/bin/sh\nprintf ran >> '{}'\n", fx.marker().display()),
        );
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![("PATH", path_of(&[&bin_dir]))],
            server: Some(&server),
            cwd: Some(cwd),
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        let shown = bin_dir.display().to_string();
        let outcome = refused_with(
            &result,
            &[&format!("PATH entry {shown}"), "inside the work tree"],
        )
        .and_then(|()| {
            let (ran, requests) = (calls(&log).len(), server.requests().len());
            let marker = fx.marker().exists();
            (ran == 0 && requests == 0 && !marker)
                .then_some(())
                .ok_or_else(|| format!("calls={ran} requests={requests} marker={marker}"))
        });
        rows.push((name.to_owned(), outcome));
    }
    assert_rows(rows);
}

/// `LIAR`: fails the four questions about roots, as subcommands, and answers everything else.
const LIAR: &str = r#"cmd=""; skip=0
for a in "$@"; do
  if [ "$skip" = 1 ]; then skip=0; continue; fi
  case "$a" in -C|-c) skip=1;; -*) ;; *) cmd="$a"; break;; esac
done
case "$cmd $*" in
  "rev-parse "*--show-toplevel*|"rev-parse "*--absolute-git-dir*|"rev-parse "*--git-common-dir*|"worktree "*) exit 1;;
esac"#;

/// The questions about roots; a restack that learns nothing from the config asks none of them.
const QUESTIONS: [&str; 4] = [
    "--show-toplevel",
    "--absolute-git-dir",
    "--git-common-dir",
    "worktree list",
];

/// `core.worktree` names a directory and nothing else: the operator's own `git` there runs (it
/// is theirs), every call carries `--work-tree=<the operator's tree>`, and the restack lands in
/// the operator's repository. The lying `git` is never asked a root question.
#[test]
fn h3_core_worktree_names_nothing() {
    let hidden = SPELLINGS
        .iter()
        .find(|spelling| spelling.0.starts_with("A3 "))
        .expect("A3");
    let plain = SPELLINGS
        .iter()
        .find(|s| s.0.starts_with("W1 "))
        .expect("W1");
    let in_worktree = SPELLINGS
        .iter()
        .find(|s| s.0.starts_with("W9 "))
        .expect("W9");
    let cases: [(&str, &Spelling, &str); 6] = [
        ("R1 core.worktree in config", plain, ""),
        ("R1 core.worktree in config.worktree", in_worktree, ""),
        ("R1 hidden core.worktree", hidden, ""),
        ("R1-lie core.worktree in config", plain, LIAR),
        ("R1-lie core.worktree in config.worktree", in_worktree, LIAR),
        ("R1-lie hidden core.worktree", hidden, LIAR),
    ];
    let mut rows = Vec::new();
    for (name, spelling, prelude) in cases {
        let Row { fx, hostile, cwd } = row(spelling);
        let (bin, log) = logging_git(&fx, "hostile/bin", prelude);
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![("PATH", path_of(&[&bin]))],
            server: Some(&server),
            cwd: Some(cwd.clone()),
            ..Run::default()
        }
        .go(&fx);
        report(name, &result);
        let tree = cwd.canonicalize().expect("tree").display().to_string();
        let all = calls(&log);
        let outcome = served_by(&fx, &server, &result, COMMITTER).and_then(|()| {
            let carried = all
                .iter()
                .any(|call| call.contains(&format!("--work-tree={tree} ")));
            let asked: Vec<&String> = all
                .iter()
                .filter(|call| QUESTIONS.iter().any(|question| call.contains(question)))
                .collect();
            if !carried {
                Err(format!("no call carries --work-tree={tree}: {all:?}"))
            } else if !asked.is_empty() {
                Err(format!("a root question was asked: {asked:?}"))
            } else if !holds_only(&hostile, &["bin"]) {
                Err("the hostile directory was written".to_owned())
            } else {
                Ok(())
            }
        });
        rows.push((name.to_owned(), outcome));
    }
    assert_rows(rows);
}

/// The same `core.worktree` row run from a plain clone, shown with plain Git so the plant is
/// live: the tree Git reports there is the hostile directory.
#[test]
fn h3_control_plain_git_takes_the_hostile_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let hostile = fx.out.path().join("hostile");
    fs::create_dir_all(&hostile).expect("hostile");
    fx.config("core.worktree", &hostile.display().to_string());
    let out = isolated()
        .arg("-C")
        .arg(fx.path())
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .expect("git");
    let shown = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    assert_eq!(
        shown,
        hostile
            .canonicalize()
            .expect("canonical")
            .display()
            .to_string()
    );
    assert!(git(&fx.path(), &["status", "--porcelain"]) || !shown.is_empty());
}
