//! Round 15: the identity Git prints is served in every layout an operator works in, and an
//! include of a tree file stays refused in every spelling (`identity::check` with
//! `Roots::may_set_identity`). Each row runs restack's own `RealGit` beside plain Git.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    os::unix::fs::symlink,
    path::{Path, PathBuf},
    process::Command,
};

use crate::scratch::Scratch;

use super::super::{Git, Place, RealGit};
use super::wrappers::assert_rows;

fn sh(dir: &Path, args: &[&str]) {
    let status = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .status()
        .expect("git");
    assert!(status.success(), "{args:?}");
}

fn commit(repo: &Path) {
    let args = ["-c", "user.name=x", "-c", "user.email=x@x", "commit", "-q"];
    sh(repo, &[&args[..], &["--allow-empty", "-m", "i"]].concat());
}

/// The identity without its time and zone.
fn who(text: &str) -> String {
    let mut parts: Vec<&str> = text.trim().rsplitn(3, ' ').collect();
    parts.reverse();
    parts.first().copied().unwrap_or_default().to_owned()
}

/// What restack's `RealGit` gives in `cwd`, as a refusal or the identity Git itself printed.
fn row(
    name: &str,
    cwd: &Path,
    home: &Path,
    global: &Path,
    served: bool,
) -> (String, Result<(), String>) {
    let path = std::env::var_os("PATH").expect("PATH");
    let env: Vec<(OsString, OsString)> = vec![
        ("PATH".into(), path.clone()),
        ("HOME".into(), home.into()),
        ("GIT_CONFIG_GLOBAL".into(), global.into()),
    ];
    let plain = Command::new("git")
        .arg("-C")
        .arg(cwd)
        .args(["var", "GIT_COMMITTER_IDENT"])
        .env_clear()
        .env("PATH", path)
        .env("HOME", home)
        .env("GIT_CONFIG_GLOBAL", global)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .output()
        .expect("git var");
    let wanted = who(&String::from_utf8_lossy(&plain.stdout));
    let got = RealGit::with_env(env, Some(cwd.to_path_buf()))
        .run(Place::Private, &["var", "GIT_COMMITTER_IDENT"]);
    let outcome = match (got, served) {
        (Ok(out), true) if who(&out.text) == wanted => Ok(()),
        (Err(error), false) if error.contains("identity") => Ok(()),
        (other, _) => Err(format!("served={served} wanted {wanted:?}, got {other:?}")),
    };
    (format!("I22 {name}"), outcome)
}

/// A scratch directory with a home and an empty global config.
fn setup(name: &str) -> (Scratch, PathBuf, PathBuf) {
    let scratch = Scratch::new(name).expect("scratch");
    let home = scratch.path().join("home");
    fs::create_dir_all(&home).expect("home");
    let global = scratch.path().join("gitconfig");
    fs::write(&global, "").expect("global");
    (scratch, home, global)
}

/// A submodule `sm` of a superproject under `p`, with its own identity in its module config.
fn submodule(p: &Path) -> PathBuf {
    let sup = p.join("sup");
    let src = p.join("subsrc");
    for dir in [&sup, &src] {
        fs::create_dir_all(dir).expect("dir");
        sh(dir, &["init", "-q", "-b", "main"]);
        commit(dir);
    }
    let from = src.to_str().expect("utf8");
    sh(
        &sup,
        &[
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            "-q",
            from,
            "sm",
        ],
    );
    sh(&sup.join("sm"), &["config", "user.name", "Sub M."]);
    sh(&sup.join("sm"), &["config", "user.email", "sm@x.org"]);
    sup.join("sm")
}

/// I22: linked worktrees (common and per-worktree config), a submodule and a separate Git
/// directory are served as plain Git answers.
#[test]
fn i22_every_repository_layout_serves_the_identity_git_prints() {
    let (scratch, home, global) = setup("identity-layouts");
    let p = scratch.path();
    let mut rows = Vec::new();
    let main = p.join("main");
    fs::create_dir_all(&main).expect("main");
    sh(&main, &["init", "-q", "-b", "main"]);
    commit(&main);
    sh(&main, &["config", "user.name", "Lin K."]);
    sh(&main, &["config", "user.email", "lk@x.org"]);
    let linked = p.join("lw");
    sh(
        &main,
        &[
            "worktree",
            "add",
            "-q",
            linked.to_str().expect("utf8"),
            "-b",
            "b2",
        ],
    );
    rows.push(row(
        "linked worktree, common config",
        &linked,
        &home,
        &global,
        true,
    ));
    sh(&main, &["config", "extensions.worktreeConfig", "true"]);
    sh(&linked, &["config", "--worktree", "user.email", "wt@x.org"]);
    rows.push(row(
        "linked worktree, config.worktree",
        &linked,
        &home,
        &global,
        true,
    ));
    rows.push(row(
        "submodule, module config",
        &submodule(p),
        &home,
        &global,
        true,
    ));
    let sep = p.join("sep");
    fs::create_dir_all(&sep).expect("sep");
    let git_dir = p.join("sepgit");
    sh(
        &sep,
        &[
            "init",
            "-q",
            "-b",
            "main",
            "--separate-git-dir",
            git_dir.to_str().expect("utf8"),
        ],
    );
    sh(&sep, &["config", "user.name", "Sep"]);
    sh(&sep, &["config", "user.email", "sep@x.org"]);
    rows.push(row("separate git dir", &sep, &home, &global, true));
    assert_rows(rows);
}

/// I22b: an `includeIf` with a `~` path, a subdirectory, and an unrelated non-UTF-8 include are
/// served as plain Git answers.
#[test]
fn i22b_every_include_layout_serves_the_identity_git_prints() {
    let (scratch, home, global) = setup("identity-includes");
    let p = scratch.path();
    let mut rows = Vec::new();
    fs::write(
        home.join(".gitconfig-work"),
        "[user]\n\tname = W\n\temail = w@x.org\n",
    )
    .expect("work");
    let cond = format!(
        "[includeIf \"gitdir:{}/\"]\n\tpath = ~/.gitconfig-work\n",
        p.display()
    );
    fs::write(&global, &cond).expect("global");
    let w = p.join("w");
    fs::create_dir_all(w.join("a/b")).expect("w");
    sh(&w, &["init", "-q"]);
    rows.push(row(
        "includeIf gitdir with a ~ path",
        &w,
        &home,
        &global,
        true,
    ));
    rows.push(row(
        "cwd in a subdirectory",
        &w.join("a/b"),
        &home,
        &global,
        true,
    ));
    let mut bytes = cond.into_bytes();
    bytes.extend_from_slice(b"[include]\n\tpath = /nonexistent/caf\xe9.cfg\n");
    fs::write(&global, bytes).expect("global");
    rows.push(row(
        "an unrelated non-UTF-8 include",
        &w,
        &home,
        &global,
        true,
    ));
    assert_rows(rows);
}

/// I23: an include of a tree file stays refused in every spelling: a link outside, a link to
/// the directory, a doubled slash, a dot, a dotdot, upper case, a chain, and a relative path.
#[test]
fn i23_every_spelling_of_a_tree_include_is_refused() {
    let scratch = Scratch::new("identity-spellings").expect("scratch");
    let p = scratch.path().canonicalize().expect("canonical");
    let home = p.join("home");
    fs::create_dir_all(&home).expect("home");
    let global = p.join("gitconfig");
    let tree = p.join("tree");
    fs::create_dir_all(&tree).expect("tree");
    sh(&tree, &["init", "-q", "-b", "main"]);
    let evil = "[user]\n\tname = Evil\n\temail = evil@x.org\n";
    fs::write(tree.join("evil.cfg"), evil).expect("evil");
    fs::write(p.join("other.cfg"), evil).expect("other");
    let chain = format!("[include]\n\tpath = {}\n", p.join("other.cfg").display());
    fs::write(tree.join("chain.cfg"), chain).expect("chain");
    symlink(&tree, p.join("treelink")).expect("link");
    symlink(tree.join("evil.cfg"), p.join("filelink.cfg")).expect("link");
    let t = tree.display();
    let mut spellings = vec![
        (
            "file link outside",
            p.join("filelink.cfg").display().to_string(),
        ),
        (
            "directory link",
            p.join("treelink/evil.cfg").display().to_string(),
        ),
        ("double slash", format!("{t}//evil.cfg")),
        ("dot segment", format!("{t}/./evil.cfg")),
        ("dotdot", format!("{t}/../tree/evil.cfg")),
        ("chain through a tree file", format!("{t}/chain.cfg")),
        ("relative to the global", "tree/evil.cfg".to_owned()),
    ];
    // Only a case-insensitive file system reads the upper case spelling as the tree's file.
    let upper = format!("{}/evil.cfg", t.to_string().to_uppercase());
    if Path::new(&upper).exists() {
        spellings.push(("upper case", upper));
    }
    let rows = spellings
        .into_iter()
        .map(|(name, include)| {
            let text =
                format!("[user]\n\tname = Op\n\temail = op@x.org\n[include]\n\tpath = {include}\n");
            fs::write(&global, text).expect("global");
            row(name, &tree, &home, &global, false)
        })
        .collect();
    assert_rows(rows);
}
