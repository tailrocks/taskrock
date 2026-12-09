use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use super::super::{Git, Output, Place, Query, RealGit};
use crate::scratch::Scratch;

pub(super) struct Repo(pub(super) PathBuf);

impl Repo {
    /// Run `git -C <repo> <args>` with no user or system config.
    pub(super) fn run(&self, args: &[&str]) -> Result<Output, String> {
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

impl Git for Repo {
    fn query(&self, query: Query) -> Result<Output, String> {
        Self::run(self, query.args())
    }

    fn run(&self, _place: Place<'_>, args: &[&str]) -> Result<Output, String> {
        Self::run(self, args)
    }
}

/// A `git` that reads no user or system config, so a signing or hook setting on the
/// machine cannot change, slow down or prompt during the test.
pub(super) fn isolated() -> Command {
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

pub(super) fn git(path: &Path, args: &[&str]) -> bool {
    isolated()
        .arg("-C")
        .arg(path)
        .args(args)
        .status()
        .is_ok_and(|status| status.success())
}

#[test]
fn real_git_keeps_raw_output() {
    let Ok(output) = RealGit::inherited().query(Query::Version) else {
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

#[test]
fn shadowing_origin_main_tag_does_not_change_remote_rebase_target() {
    let folder = Scratch::new("restack-shadow-ref").expect("create repository directory");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    fs::write(path.join("base"), "base").expect("base file");
    assert!(git(&path, &["add", "base"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "remote-target"]));
    fs::write(path.join("upstream"), "target").expect("upstream file");
    assert!(git(&path, &["add", "upstream"]));
    assert!(git(&path, &["commit", "-qm", "upstream"]));
    let target = rev(&repo, "HEAD");
    assert!(git(
        &path,
        &["update-ref", "refs/remotes/origin/main", &target]
    ));
    assert!(git(&path, &["checkout", "-qb", "shadow"]));
    fs::write(path.join("shadow"), "tag target").expect("shadow file");
    assert!(git(&path, &["add", "shadow"]));
    assert!(git(&path, &["commit", "-qm", "shadow"]));
    let shadow = rev(&repo, "HEAD");
    assert!(git(&path, &["tag", "origin/main", &shadow]));
    assert_eq!(rev(&repo, "origin/main"), shadow);
    assert_eq!(rev(&repo, "refs/remotes/origin/main"), target);
    assert!(git(&path, &["checkout", "-qb", "child", &base]));
    fs::write(path.join("child"), "child").expect("child file");
    assert!(git(&path, &["add", "child"]));
    assert!(git(&path, &["commit", "-qm", "child"]));
    assert!(git(
        &path,
        &["rebase", "--onto", "refs/remotes/origin/main", &base]
    ));
    assert_eq!(rev(&repo, "HEAD^"), target);
}

pub(super) fn init(path: &Path) {
    assert!(git(path, &["init", "-q"]));
    assert!(git(path, &["config", "user.email", "test@example.com"]));
    assert!(git(path, &["config", "user.name", "Test"]));
}

pub(super) fn rev(repo: &Repo, name: &str) -> String {
    repo.run(&["rev-parse", name])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}
