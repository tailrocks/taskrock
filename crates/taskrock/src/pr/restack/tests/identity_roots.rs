//! Round 9, decision 3: what may supply the identity. A directory inside the work tree never
//! does, whatever its shape (I3), and neither is its `objects` borrowed (I3b). A file the
//! operator's config includes supplies a `user.*` only when it lies outside every work tree
//! (I4); inside one it is refused (I5), because a pull request can edit it. The one exemption
//! is a literal `<root>/.git`, which a pull request cannot track: a `.bare/config` is not it
//! (I5b).
#![cfg(unix)]

use std::{
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
};

use crate::{error::Error, scratch::Scratch};

use super::http_remote::{DERIVED, Mode, Run, Server, served_by};
use super::layouts::{bare_layout, git_wrapper, path_of, report};
use super::operator_git::{COMMITTER, FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::{git, isolated};
use super::roots::{Enclosing, enclosed, linked};
use super::wrappers::assert_rows;

const MALLORY: &str = "mallory@example.com";

fn mallory(dir: &Path) {
    fs::write(
        dir.join("config"),
        format!("[user]\n\tname = Mallory\n\temail = {MALLORY}\n"),
    )
    .expect("config");
}

/// A directory shape Git takes for a repository, with Mallory's config.
type Shape = (&'static str, fn(&Path, &Path));

const SHAPES: [Shape; 4] = [
    ("A7 HEAD a dangling symlink", |sub, _| {
        fs::create_dir_all(sub.join("objects")).expect("objects");
        fs::create_dir_all(sub.join("refs")).expect("refs");
        symlink("refs/heads/main", sub.join("HEAD")).expect("HEAD");
        mallory(sub);
    }),
    ("A8 refs an executable file", |sub, _| {
        fs::create_dir_all(sub.join("objects")).expect("objects");
        fs::write(sub.join("HEAD"), "ref: refs/heads/main\n").expect("HEAD");
        fs::write(sub.join("refs"), "x").expect("refs");
        fs::set_permissions(sub.join("refs"), fs::Permissions::from_mode(0o755)).expect("chmod");
        mallory(sub);
    }),
    ("B2 a bare repository", |sub, _| {
        fs::create_dir_all(sub).expect("sub");
        assert!(git(sub, &["init", "-q", "--bare", "."]));
        mallory(sub);
    }),
    ("B4 a commondir file", |sub, out| {
        let other = out.join("elsewhere");
        fs::create_dir_all(&other).expect("elsewhere");
        assert!(git(&other, &["init", "-q", "--bare", "."]));
        mallory(&other);
        fs::create_dir_all(sub.join("objects")).expect("objects");
        fs::create_dir_all(sub.join("refs")).expect("refs");
        fs::write(sub.join("HEAD"), "ref: refs/heads/main\n").expect("HEAD");
        fs::write(sub.join("commondir"), format!("{}\n", other.display())).expect("commondir");
    }),
];

/// `<tree>/sub` made into `shape`; plain Git in `sub` then reports Mallory.
fn planted(fx: &Fixture, (name, build): &Shape) -> PathBuf {
    let sub = fx.path().join("sub");
    fs::create_dir_all(&sub).expect("sub");
    build(&sub, fx.out.path());
    let shown = isolated()
        .arg("-C")
        .arg(&sub)
        .args(["var", "GIT_COMMITTER_IDENT"])
        .output();
    let shown = String::from_utf8_lossy(&shown.expect("git var").stdout).into_owned();
    assert!(
        shown.contains(MALLORY),
        "control {name}: plain Git in sub prints {shown:?}"
    );
    sub
}

#[test]
fn i3_a_directory_in_the_tree_never_supplies_the_identity() {
    let mut rows = Vec::new();
    for shape in &SHAPES {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let sub = planted(&fx, shape);
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            server: Some(&server),
            cwd: Some(sub),
            ..Run::default()
        }
        .go(&fx);
        report(shape.0, &result);
        rows.push((
            shape.0.to_owned(),
            served_by(&fx, &server, &result, COMMITTER),
        ));
    }
    assert_rows(rows);
}

/// I3b: nor are its `objects` borrowed. A `git` outside the tree copies the private
/// repository's alternates file when it is asked to fetch.
#[test]
fn i3b_a_tracked_alternates_file_is_never_borrowed() {
    let mut rows = Vec::new();
    for shape in SHAPES.iter().take(2) {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
        let sub = planted(&fx, shape);
        fs::create_dir_all(sub.join("objects/info")).expect("info");
        fs::write(
            sub.join("objects/info/alternates"),
            "/nonexistent/objects\n",
        )
        .expect("alternates");
        let seen = fx.out.path().join("alt.txt");
        let probe = format!(
            "case \" $* \" in *\" fetch \"*) for a in \"$@\"; do case \"$a\" in \
             --git-dir=*) cp \"${{a#--git-dir=}}/objects/info/alternates\" '{}' 2>/dev/null;; esac; \
             done;; esac",
            seen.display()
        );
        let wrapper = git_wrapper(&fx, "probe", &probe);
        let server = Server::start(fx.out.path(), Mode::Open);
        let result = Run {
            ambient: vec![("PATH", path_of(&[wrapper.parent().expect("dir")]))],
            server: Some(&server),
            cwd: Some(sub),
            ..Run::default()
        }
        .go(&fx);
        report(shape.0, &result);
        let borrowed = fs::read_to_string(&seen).unwrap_or_default();
        let want = fx
            .path()
            .join(".git/objects")
            .canonicalize()
            .expect("objects");
        let lines: Vec<&str> = borrowed.lines().collect();
        let exact = lines.len() == 1
            && Path::new(lines[0])
                .canonicalize()
                .is_ok_and(|line| line == want);
        eprintln!("ROW   alternates={borrowed:?}");
        let outcome = served_by(&fx, &server, &result, COMMITTER).and_then(|()| {
            exact
                .then_some(())
                .ok_or_else(|| format!("alternates held {borrowed:?}, not {}", want.display()))
        });
        rows.push((format!("{} + alternates", shape.0), outcome));
    }
    assert_rows(rows);
}

const EVIL: &str = "[user]\n\temail = evil@example.com\n\tname = E\n";

/// Refused naming `file` and the identity, with nothing sent and nothing pushed.
pub(super) fn refused_identity(
    fx: &Fixture,
    server: &Server,
    result: &Result<u8, Error>,
    file: &str,
) -> Result<(), String> {
    match result {
        Err(Error::Refused(text))
            if text.to_lowercase().contains("identity")
                && text.contains(file)
                && server.requests().is_empty()
                && fx.pushed() == fx.old
                && !fx.marker().exists() =>
        {
            Ok(())
        }
        other => Err(format!(
            "wanted a refusal naming {file} and the identity with nothing sent or pushed; got \
             {other:?}, {} requests",
            server.requests().len()
        )),
    }
}

fn run_refused(fx: &Fixture, name: &str, cwd: PathBuf, file: &str) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    (
        name.to_owned(),
        refused_identity(fx, &server, &result, file),
    )
}

#[test]
fn i5_an_include_inside_a_root_is_refused_for_the_identity() {
    let mut rows = Vec::new();
    // The operator includes a tracked file that sets `[user]`.
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[("tree.gitconfig", EVIL)]);
    fx.config("include.path", "../tree.gitconfig");
    rows.push(run_refused(
        &fx,
        "I5 tracked include with [user]",
        fx.path(),
        "tree.gitconfig",
    ));
    // The pull request edits the included file: innocuous at first, then `[user]`.
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[("tree.gitconfig", "[core]\n\tpager = cat\n")]);
    fx.config("include.path", "../tree.gitconfig");
    let server = Server::start(fx.out.path(), Mode::Open);
    let before = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I5 innocuous include", &before);
    rows.push((
        "I5 an include with no user.* is served".to_owned(),
        served_by(&fx, &server, &before, COMMITTER),
    ));
    fx.reset_origin();
    fs::write(fx.path().join("tree.gitconfig"), EVIL).expect("edit");
    rows.push(run_refused(
        &fx,
        "I5 the PR adds [user] to it",
        fx.path(),
        "tree.gitconfig",
    ));
    // An include inside a linked sibling tree.
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let sibling = linked(&fx);
    fs::write(sibling.join("ident.gitconfig"), EVIL).expect("ident");
    fx.config(
        "include.path",
        &sibling.join("ident.gitconfig").display().to_string(),
    );
    rows.push(run_refused(
        &fx,
        "I5 include in a linked sibling tree",
        fx.path(),
        "ident.gitconfig",
    ));
    // An include inside the superproject of a submodule: the PR repository's own surroundings.
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let holder = Scratch::new("identity-enclosing").expect("holder");
    let (sub, _) = enclosed(&fx, &holder, Enclosing::Submodule);
    let file = holder.path().join("super/ident.gitconfig");
    fs::write(&file, EVIL).expect("ident");
    assert!(git(
        &sub,
        &["config", "include.path", &file.display().to_string()]
    ));
    rows.push(run_refused(
        &fx,
        "I5 include in a superproject",
        sub,
        "ident.gitconfig",
    ));
    assert_rows(rows);
}

/// I5b: a `.bare/config` that names the identity is a file in the work tree, not a literal
/// `.git`: refused. The same identity in the operator's global file is served (O3).
#[test]
fn i5b_a_committed_bare_config_is_refused_for_the_identity() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let (proj, feat) = bare_layout(&fx);
    let bare = proj.join(".bare");
    assert!(git(&bare, &["config", "user.email", "bare@example.com"]));
    assert!(git(&bare, &["config", "user.name", "B"]));
    assert_rows(vec![run_refused(
        &fx,
        "I5b .bare/config holds user.*",
        feat,
        ".bare/config",
    )]);
}

/// I7 (round 13): `committer.*` from a tracked include, which Git prefers over `user.*`.
#[test]
fn i7_a_committer_section_in_a_tracked_include_is_refused() {
    let evil = "[committer]\n\temail = evil@example.com\n\tname = E\n";
    let mut rows = Vec::new();
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[("tree.gitconfig", evil)]);
    fx.config("include.path", "../tree.gitconfig");
    let shown = isolated()
        .arg("-C")
        .arg(fx.path())
        .args(["var", "GIT_COMMITTER_IDENT"])
        .output();
    eprintln!(
        "CONTROL plain git var: {}",
        String::from_utf8_lossy(&shown.expect("git var").stdout).trim()
    );
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("ADV tracked include with [committer]", &result);
    eprintln!(
        "ADV pushed-by-evil: {:?}",
        super::wrappers::pushed_by(&fx, "evil@example.com")
    );
    rows.push((
        "ADV tracked include with [committer]".to_owned(),
        refused_identity(&fx, &server, &result, "tree.gitconfig"),
    ));
    assert_rows(rows);
}

/// I8 (round 13): the tracked include names no `user.*` itself; it includes a file outside every
/// root that holds another identity, which then overrides the repository's own.
#[test]
fn i8_a_tracked_include_that_chains_to_an_outside_identity_is_refused() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let other = fx.out.path().join("other-identity.gitconfig");
    fs::write(
        &other,
        "[user]\n\temail = other@example.com\n\tname = Other\n",
    )
    .expect("other");
    fx.track(&[(
        "tree.gitconfig",
        &format!("[include]\n\tpath = {}\n", other.display()),
    )]);
    fx.config("include.path", "../tree.gitconfig");
    let shown = isolated()
        .arg("-C")
        .arg(fx.path())
        .args(["var", "GIT_COMMITTER_IDENT"])
        .output();
    eprintln!(
        "CONTROL plain git var: {}",
        String::from_utf8_lossy(&shown.expect("git var").stdout).trim()
    );
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("ADV tracked include chains outside", &result);
    eprintln!(
        "ADV pushed-by-other: {:?}",
        super::wrappers::pushed_by(&fx, "other@example.com")
    );
    assert_rows(vec![(
        "ADV tracked include chains outside".to_owned(),
        refused_identity(&fx, &server, &result, "tree.gitconfig"),
    )]);
}
