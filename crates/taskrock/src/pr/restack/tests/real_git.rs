use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use super::super::{Git, Output, RealGit};
use crate::scratch::Scratch;

struct Repo(PathBuf);

impl Git for Repo {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let result = isolated()
            .arg("-C")
            .arg(&self.0)
            .args(args)
            .output()
            .map_err(|error| error.to_string())?;
        Ok(Output {
            success: result.status.success(),
            text: String::from_utf8_lossy(&result.stdout).into_owned(),
        })
    }
}

/// A `git` that reads no user or system config, so a signing or hook setting on the
/// machine cannot change, slow down or prompt during the test.
fn isolated() -> Command {
    let mut command = Command::new("git");
    for name in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_COMMON_DIR",
        "GIT_NAMESPACE",
        "GIT_CEILING_DIRECTORIES",
    ] {
        command.env_remove(name);
    }
    command
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .args([
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=/dev/null",
        ]);
    command
}

fn git(path: &Path, args: &[&str]) -> bool {
    isolated()
        .arg("-C")
        .arg(path)
        .args(args)
        .status()
        .is_ok_and(|status| status.success())
}

#[test]
fn nul_delimited_non_ascii_ignored_directory_collides() {
    if Command::new("git").arg("--version").output().is_err() {
        eprintln!("skipping: git is unavailable");
        return;
    }
    let folder = Scratch::new("restack-git").expect("create repository directory");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    assert!(git(&path, &["init", "-q"]));
    assert!(git(&path, &["config", "user.email", "test@example.com"]));
    assert!(git(&path, &["config", "user.name", "Test"]));
    fs::write(path.join("tracked"), "one").expect("tracked file");
    fs::write(path.join(".gitignore"), "ignored-é/\n").expect("ignore rule");
    assert!(git(&path, &["add", "tracked", ".gitignore"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = repo
        .run(&["rev-parse", "HEAD"])
        .expect("base")
        .text
        .trim()
        .to_owned();
    assert!(git(&path, &["branch", "target"]));
    assert!(git(&path, &["checkout", "-q", "target"]));
    fs::create_dir_all(path.join("ignored-é")).expect("ignored directory");
    fs::write(path.join("ignored-é/new.txt"), "target").expect("changed target file");
    assert!(git(&path, &["add", "-f", "ignored-é/new.txt"]));
    assert!(git(&path, &["commit", "-qm", "target change"]));
    assert!(git(&path, &["checkout", "-q", &base]));
    fs::create_dir_all(path.join("ignored-é")).expect("restore ignored directory");
    fs::write(path.join("ignored-é/local.txt"), "local").expect("ignored local file");
    let result = super::super::refuse_ignored_collisions(
        &repo,
        &super::super::changed_paths(&repo, &base, &base, "target").expect("paths"),
    );
    let error = result.expect_err("ignored directory collision should be refused");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn real_git_keeps_raw_output() {
    let Ok(output) = RealGit.run(&["--version"]) else {
        eprintln!("skipping: git is unavailable");
        return;
    };
    assert!(output.text.ends_with('\n'), "{:?}", output.text);
}

#[test]
fn union_merge_attribute_cannot_hide_changed_patch_from_verification() {
    let folder = Scratch::new("restack-union").expect("create repository directory");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    assert!(git(&path, &["init", "-q"]));
    assert!(git(&path, &["config", "user.email", "test@example.com"]));
    assert!(git(&path, &["config", "user.name", "Test"]));
    fs::write(path.join(".gitattributes"), "payload -diff merge=union\n").expect("attributes");
    fs::write(path.join("payload"), "base\n").expect("payload");
    assert!(git(&path, &["add", ".gitattributes", "payload"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "target"]));
    fs::write(path.join("payload"), "base\ntarget\n").expect("target payload");
    assert!(git(&path, &["commit", "-qam", "target"]));
    let target = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "old", &base]));
    fs::write(path.join("payload"), "base\nold\n").expect("old payload");
    assert!(git(&path, &["commit", "-qam", "old"]));
    let old = rev(&repo, "HEAD");
    assert!(git(&path, &["rebase", "--onto", &target, &base]));
    let new = rev(&repo, "HEAD");
    let range = repo
        .run(&[
            "range-diff",
            "--no-color",
            &format!("{base}..{old}"),
            &format!("{target}..{new}"),
        ])
        .expect("range diff");
    assert!(super::super::equal_pairs(&range), "{}", range.text);
    assert!(!super::super::same_commit_patches(
        &repo, &base, &old, &target, &new
    ));
}

#[test]
fn an_unchanged_rebase_passes_patch_verification() {
    let folder = Scratch::new("restack-same").expect("create repository directory");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    assert!(git(&path, &["init", "-q"]));
    assert!(git(&path, &["config", "user.email", "test@example.com"]));
    assert!(git(&path, &["config", "user.name", "Test"]));
    fs::write(path.join("file"), "base\n").expect("file");
    assert!(git(&path, &["add", "file"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "target"]));
    fs::write(path.join("other"), "upstream\n").expect("other");
    assert!(git(&path, &["add", "other"]));
    assert!(git(&path, &["commit", "-qm", "target"]));
    let target = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "old", &base]));
    fs::write(path.join("file"), "base\nchild\n").expect("child");
    assert!(git(&path, &["commit", "-qam", "child"]));
    let old = rev(&repo, "HEAD");
    assert!(git(&path, &["rebase", "--onto", &target, &base]));
    let new = rev(&repo, "HEAD");
    assert_ne!(old, new);
    assert!(super::super::same_commit_patches(
        &repo, &base, &old, &target, &new
    ));
}

fn rev(repo: &Repo, name: &str) -> String {
    repo.run(&["rev-parse", name])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}
