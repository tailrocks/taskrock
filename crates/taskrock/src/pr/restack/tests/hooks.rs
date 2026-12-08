#![cfg(unix)]

use std::{ffi::OsString, fs, os::unix::fs::PermissionsExt, path::Path, process::Command};

use crate::{gh::FakeGh, scratch::Scratch};

use super::super::{Git, Output};
use super::real_git::{Repo, git};
use super::real_git_paths::NoNetworkGit;
use super::support::link;

#[test]
fn rebase_does_not_run_hooks_from_the_pr_branch() {
    let folder = Scratch::new("restack-hooks").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    fs::create_dir_all(path.join(".githooks")).expect("hooks directory");
    fs::write(path.join(".githooks/post-rewrite"), "#!/bin/sh\nexit 0\n").expect("base hook");
    executable(&path.join(".githooks/post-rewrite"));
    fs::write(path.join(".gitignore"), "ignored-data\nmarker\n").expect("ignore rules");
    fs::write(path.join("tracked"), "base").expect("tracked file");
    assert!(git(&path, &["add", ".githooks", ".gitignore", "tracked"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["config", "core.hooksPath", ".githooks"]));
    assert!(git(&path, &["checkout", "-qb", "target", &base]));
    fs::write(path.join("target"), "target").expect("target file");
    assert!(git(&path, &["add", "target"]));
    assert!(git(&path, &["commit", "-qm", "target"]));
    let target = rev(&repo, "HEAD");
    assert!(git(
        &path,
        &["update-ref", "refs/remotes/origin/main", &target]
    ));
    assert!(git(&path, &["checkout", "-qb", "feat/child", &base]));
    fs::write(
        path.join(".githooks/post-rewrite"),
        "#!/bin/sh\nrm -f ignored-data\nprintf ran > marker\n",
    )
    .expect("PR hook");
    executable(&path.join(".githooks/post-rewrite"));
    fs::write(path.join("tracked"), "child").expect("child change");
    assert!(git(&path, &["add", ".githooks/post-rewrite", "tracked"]));
    assert!(git(&path, &["commit", "-qm", "child"]));
    let old = rev(&repo, "HEAD");
    assert!(git(
        &path,
        &["remote", "add", "origin", "https://github.com/o/r"]
    ));
    fs::write(path.join("ignored-data"), "local data").expect("ignored file");
    let response = include_str!("../../../../fixtures/pull-restack-open.json")
        .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{old}\""));
    let gh = FakeGh::new().ok("pulls/5", &response);
    let git = HookGit(NoNetworkGit::new(repo));

    let _result = super::super::run(&gh, &link(), Some(&base), &git);

    assert_eq!(
        fs::read_to_string(path.join("ignored-data")).expect("ignored file remains"),
        "local data"
    );
    assert!(!path.join("marker").exists(), "PR hook ran");
}

struct HookGit(NoNetworkGit);

impl Git for HookGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        if !args.iter().any(|arg| arg == "rebase") {
            return self.0.run_os(args);
        }
        let result = Command::new("git")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(args)
            .output()
            .map_err(|error| error.to_string())?;
        Ok(Output {
            success: result.status.success(),
            text: String::from_utf8_lossy(&result.stdout).into_owned(),
        })
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        let result = self.run_os(args)?;
        Ok((result.success, result.text.into_bytes()))
    }
}

fn init(path: &Path) {
    assert!(git(path, &["init", "-q"]));
    assert!(git(path, &["config", "user.email", "test@example.com"]));
    assert!(git(path, &["config", "user.name", "Test"]));
}

fn executable(path: &Path) {
    let mut permissions = fs::metadata(path).expect("hook metadata").permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(path, permissions).expect("executable hook");
}

fn rev(repo: &Repo, name: &str) -> String {
    repo.run(&["rev-parse", name])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}
