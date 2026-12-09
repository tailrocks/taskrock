use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use super::super::{Git, Output, RealGit};
use crate::scratch::Scratch;

pub(super) struct Repo(pub(super) PathBuf);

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

    fn run_os_bytes(&self, args: &[std::ffi::OsString]) -> Result<(bool, Vec<u8>), String> {
        let result = isolated()
            .arg("-C")
            .arg(&self.0)
            .args(args)
            .output()
            .map_err(|error| error.to_string())?;
        Ok((result.status.success(), result.stdout))
    }
}

struct CwdRepo(PathBuf);

impl Git for CwdRepo {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let result = isolated()
            .current_dir(&self.0)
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
        &path,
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
    let Ok(output) = RealGit::inherited().run(&["--version"]) else {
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
fn root_ignored_collision_is_found_when_git_starts_in_a_subdirectory() {
    let folder = Scratch::new("restack-subdir").expect("create repository directory");
    let path = folder.path().to_path_buf();
    let nested = path.join("nested");
    fs::create_dir(&nested).expect("nested directory");
    let repo = Repo(path.clone());
    init(&path);
    fs::write(path.join(".gitignore"), "root-cache/\n").expect("ignore rule");
    assert!(git(&path, &["add", ".gitignore"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "target"]));
    fs::create_dir(path.join("root-cache")).expect("target directory");
    fs::write(path.join("root-cache/item"), "target").expect("target path");
    assert!(git(&path, &["add", "-f", "root-cache/item"]));
    assert!(git(&path, &["commit", "-qm", "target"]));
    assert!(git(&path, &["checkout", "-q", "--detach", &base]));
    fs::create_dir(path.join("root-cache")).expect("ignored directory");
    fs::write(path.join("root-cache/local"), "local").expect("ignored local file");
    let cwd_repo = CwdRepo(nested);
    let root_git = super::super::RootGit {
        git: &cwd_repo,
        root: path.clone(),
    };
    let changed =
        super::super::changed_paths(&root_git, &base, &base, "target").expect("changed paths");
    let error = super::super::refuse_ignored_collisions(&root_git, &path, &changed)
        .expect_err("root ignored entry collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn case_insensitive_ignored_path_collision_is_refused() {
    let folder = Scratch::new("restack-case").expect("create repository directory");
    let path = folder.path().to_path_buf();
    fs::write(path.join("probe"), "probe").expect("filesystem probe");
    if !path.join("PROBE").exists() {
        eprintln!("skipping: Scratch folder is case-sensitive");
        return;
    }
    let repo = Repo(path.clone());
    init(&path);
    fs::write(path.join(".gitignore"), ".env\n").expect("ignore rule");
    assert!(git(&path, &["add", ".gitignore"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "target"]));
    fs::write(path.join(".ENV"), "target").expect("target uppercase path");
    assert!(git(&path, &["add", "-f", ".ENV"]));
    assert!(git(&path, &["commit", "-qm", "target"]));
    assert!(git(&path, &["checkout", "-q", "--detach", &base]));
    fs::write(path.join(".env"), "local").expect("ignored lowercase path");
    let changed =
        super::super::changed_paths(&repo, &base, &base, "target").expect("changed paths");
    let error = super::super::refuse_ignored_collisions(&repo, &path, &changed)
        .expect_err("case-insensitive path collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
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
