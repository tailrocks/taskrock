//! Round 9, decision 1 (and 6): discovery is ours. The repository is the first `.git` entry on
//! the way up from the operator's directory: a directory, or a file that says exactly
//! `gitdir: <path>`, followed through `commondir`. Nothing else is a repository, and a pointer
//! that cannot be followed is refused before any program runs. The repository that was used is
//! seen in the committer of the pushed commit.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink, path::PathBuf};

use super::http_remote::{DERIVED, Run};
use super::layouts::{bare_layout, global_identity, refused_row, serve_row};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::git;
use super::roots::linked;
use super::wrappers::assert_rows;

/// The text of a pointer file naming the clone `x`.
type PointerText = fn(&PathBuf) -> String;

const POINTED: &str = "ptr@example.com";

fn fresh() -> Fixture {
    Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED)
}

fn at(cwd: PathBuf) -> Run<'static> {
    Run {
        cwd: Some(cwd),
        ..Run::default()
    }
}

/// `<out>/xclone`, a clone with its own committer, and an empty `<out>/dir` to point from.
fn pointed(fx: &Fixture) -> (PathBuf, PathBuf) {
    let x = fx.clone_into(&fx.out.path().join("xclone"));
    assert!(git(&x, &["config", "user.email", POINTED]));
    let dir = fx.out.path().join("dir");
    fs::create_dir_all(&dir).expect("dir");
    (x, dir)
}

#[test]
fn d1_the_nearest_dot_git_wins() {
    let fx = fresh();
    let deep = fx.path().join("a/b");
    fs::create_dir_all(&deep).expect("deep");
    let outer = serve_row(&fx, "D1 deep in the tree", at(deep), COMMITTER);
    let fx = fresh();
    let inner = fx.clone_into(&fx.path().join("inner"));
    assert!(git(&inner, &["config", "user.email", "inner@example.com"]));
    fs::create_dir_all(inner.join("x")).expect("x");
    let nested = serve_row(
        &fx,
        "D1 nested clone",
        at(inner.join("x")),
        "inner@example.com",
    );
    let fx = fresh();
    let nowhere = fx.out.path().join("nowhere");
    fs::create_dir_all(&nowhere).expect("nowhere");
    let none = refused_row(&fx, "D1 no repository", nowhere, "work tree is not found");
    let bare = fx.out.path().join("repo.git");
    let (from, to) = (fx.path().display().to_string(), bare.display().to_string());
    assert!(git(fx.out.path(), &["clone", "-q", "--bare", &from, &to]));
    let inside = refused_row(
        &fx,
        "D1 inside a bare clone",
        bare,
        "work tree is not found",
    );
    assert_rows(vec![outer, nested, none, inside]);
}

#[test]
fn d2_a_pointer_file_is_followed_exactly() {
    let mut rows = Vec::new();
    let texts: [(&str, PointerText); 3] = [
        ("absolute", |x| format!("gitdir: {}/.git\n", x.display())),
        ("relative", |_| "gitdir: ../xclone/.git\n".to_owned()),
        ("CRLF", |x| format!("gitdir: {}/.git\r\n", x.display())),
    ];
    for (name, text) in texts {
        let fx = fresh();
        let (x, dir) = pointed(&fx);
        fs::write(dir.join(".git"), text(&x)).expect("pointer");
        rows.push(serve_row(&fx, &format!("D2 {name}"), at(dir), POINTED));
    }
    let fx = fresh();
    let (x, dir) = pointed(&fx);
    symlink(x.join(".git"), dir.join(".git")).expect("symlink");
    rows.push(serve_row(
        &fx,
        "D2 .git symlink to a directory",
        at(dir),
        POINTED,
    ));
    let fx = fresh();
    let dir = fx.out.path().join("dir");
    fs::create_dir_all(&dir).expect("dir");
    let (from, to) = (fx.path().display().to_string(), dir.join(".bare"));
    assert!(git(
        &dir,
        &["clone", "-q", "--bare", &from, &to.display().to_string()]
    ));
    fs::write(dir.join(".git"), "gitdir: ./.bare\n").expect("pointer");
    let global = global_identity(&fx, "g@example.com");
    let run = Run {
        ambient: vec![global],
        ..at(dir)
    };
    rows.push(serve_row(&fx, "D2 gitdir: ./.bare", run, "g@example.com"));
    assert_rows(rows);
}

#[test]
fn d2_a_pointer_that_cannot_be_followed_is_refused() {
    let fx = fresh();
    let (x, dir) = pointed(&fx);
    let file = fx.path().join("f").display().to_string();
    // A link whose name holds a carriage return resolves to the real Git directory, so only the
    // rule that a pointer line holds no CR (`untrusted::is_plain`) refuses it.
    let cr_link = x.join("cr\rlink");
    symlink(x.join(".git"), &cr_link).expect("link");
    let cases: [(&str, Vec<u8>); 8] = [
        ("empty", Vec::new()),
        (
            "two lines",
            format!("gitdir: {0}/.git\ngitdir: {0}/.git\n", x.display()).into_bytes(),
        ),
        ("missing target", b"gitdir: /nonexistent/g\n".to_vec()),
        (
            "no space after the colon",
            format!("gitdir:{}/.git\n", x.display()).into_bytes(),
        ),
        (
            "NUL in the path",
            format!("gitdir: {}/.git\0\n", x.display()).into_bytes(),
        ),
        ("byte 0xE9 in the path", {
            let mut bytes = format!("gitdir: {}/.git", x.display()).into_bytes();
            bytes.extend(b"\xE9\n");
            bytes
        }),
        ("target is a file", format!("gitdir: {file}\n").into_bytes()),
        (
            "CR in the path, to a real Git directory",
            format!("gitdir: {}\n", cr_link.display()).into_bytes(),
        ),
    ];
    let rows = cases
        .into_iter()
        .map(|(name, bytes)| {
            fs::write(dir.join(".git"), bytes).expect("pointer");
            refused_row(&fx, &format!("D2 {name}"), dir.clone(), "dir/.git")
        })
        .collect();
    assert_rows(rows);
}

#[test]
fn d3_commondir_is_followed() {
    let fx = fresh();
    let tree = linked(&fx);
    let linked_row = serve_row(&fx, "D3 linked worktree", at(tree), COMMITTER);
    let fx = fresh();
    let (_, feat) = bare_layout(&fx);
    let global = global_identity(&fx, "g@example.com");
    let run = Run {
        ambient: vec![global],
        ..at(feat)
    };
    let bare = serve_row(&fx, "D3 .bare layout, from proj/feat", run, "g@example.com");
    assert_rows(vec![linked_row, bare]);
}

#[test]
fn d3_a_commondir_that_cannot_be_followed_is_refused() {
    let fx = fresh();
    let tree = linked(&fx);
    let file = fx.path().join(".git/worktrees/linked/commondir");
    assert!(file.exists(), "control: no commondir at {}", file.display());
    let rows = [("empty", ""), ("missing target", "../../nonexistent\n")]
        .into_iter()
        .map(|(name, text)| {
            fs::write(&file, text).expect("commondir");
            refused_row(
                &fx,
                &format!("D3 commondir {name}"),
                tree.clone(),
                "commondir",
            )
        })
        .collect();
    assert_rows(rows);
}

/// D4: the record of a linked work tree is a root, so one that cannot be read exactly is a
/// refusal and never "no linked tree": an unreadable `worktrees` directory, and a `gitdir`
/// record whose path holds a line break (read as its first line it would name another path).
#[test]
fn d4_a_linked_tree_record_that_cannot_be_read_is_refused() {
    use std::os::unix::fs::PermissionsExt;
    let fx = fresh();
    linked(&fx);
    let admin = fx.path().join(".git/worktrees");
    let record = admin.join("linked/gitdir");
    assert!(
        record.exists(),
        "control: no record at {}",
        record.display()
    );
    let kept = fs::read_to_string(&record).expect("record");
    fs::write(&record, format!("{}\nmore\n", kept.trim_end())).expect("break");
    let broken = refused_row(&fx, "D4 line break in a gitdir record", fx.path(), "gitdir");
    let fx = fresh();
    linked(&fx);
    let admin = fx.path().join(".git/worktrees");
    fs::set_permissions(&admin, fs::Permissions::from_mode(0o000)).expect("lock");
    let locked = refused_row(
        &fx,
        "D4 unreadable worktrees directory",
        fx.path(),
        "worktrees",
    );
    fs::set_permissions(&admin, fs::Permissions::from_mode(0o755)).expect("unlock");
    assert_rows(vec![broken, locked]);
}
