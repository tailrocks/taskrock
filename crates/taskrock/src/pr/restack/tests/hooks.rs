#![cfg(unix)]

use std::{ffi::OsString, fs, os::unix::fs::PermissionsExt, path::Path, process::Command};

use crate::{gh::FakeGh, scratch::Scratch};

use super::super::{Git, Output};
use super::real_git::{Repo, git, isolated};
use super::real_git_paths::NoNetworkGit;
use super::support::link;

#[test]
fn rebase_does_not_run_hooks_from_the_pr_branch() {
    let (_folder, _bare_folder, repo, path, bare_origin, base, old) = setup_hook_repo();
    clear_marker(&path);
    assert!(
        isolated()
            .args(["-c", "core.hooksPath=/dev/null", "-C"])
            .arg(&path)
            .args([
                "push",
                bare_origin.to_str().expect("bare path"),
                "HEAD:refs/heads/feat/child"
            ])
            .status()
            .is_ok_and(|status| status.success())
    );
    clear_marker(&path);
    let response = include_str!("../../../../fixtures/pull-restack-open.json")
        .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{old}\""));
    let gh = FakeGh::new().ok("pulls/5", &response);
    let git = HookGit {
        inner: NoNetworkGit::new(repo),
        bare_origin,
    };

    let result = super::super::run(&gh, &link(), Some(&base), &git);
    assert!(result.is_ok(), "{result:?}");

    assert_eq!(
        fs::read_to_string(path.join("ignored-data")).expect("ignored file remains"),
        "local data"
    );
    assert!(!path.join("marker").exists(), "PR hook ran");
}

fn setup_hook_repo() -> (
    Scratch,
    Scratch,
    Repo,
    std::path::PathBuf,
    std::path::PathBuf,
    String,
    String,
) {
    let folder = Scratch::new("restack-hooks").expect("scratch folder");
    let bare_folder = Scratch::new("restack-hooks-origin").expect("bare origin folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    let bare_origin = bare_folder.path().join("origin.git");
    init(&path);
    assert!(
        isolated()
            .args(["init", "--bare", "-q"])
            .arg(&bare_origin)
            .status()
            .is_ok_and(|s| s.success())
    );
    create_hook_base(&path);
    let parent = rev(&repo, "HEAD");
    assert!(git(&path, &["config", "core.hooksPath", ".githooks"]));
    create_target(&path, &repo, &parent);
    create_pr_branch(&path, &parent);
    assert!(git(
        &path,
        &["remote", "add", "origin", "https://github.com/o/r"]
    ));
    fs::write(path.join("ignored-data"), "local data").expect("ignored file");
    let old = rev(&repo, "HEAD");
    (folder, bare_folder, repo, path, bare_origin, parent, old)
}

fn clear_marker(path: &Path) {
    let marker = path.join("marker");
    if marker.exists() {
        fs::remove_file(marker).expect("clear hook marker");
    }
}

fn create_hook_base(path: &Path) {
    fs::create_dir_all(path.join(".githooks")).expect("hooks directory");
    fs::write(path.join(".githooks/post-rewrite"), "#!/bin/sh\nexit 0\n").expect("base hook");
    executable(&path.join(".githooks/post-rewrite"));
    fs::write(path.join(".gitignore"), "ignored-data\nmarker\n").expect("ignore rules");
    fs::write(path.join("tracked"), "base").expect("tracked file");
    assert!(git(path, &["add", ".githooks", ".gitignore", "tracked"]));
    assert!(git(path, &["commit", "-qm", "base"]));
}

fn create_target(path: &Path, repo: &Repo, base: &str) {
    assert!(git(path, &["checkout", "-qb", "target", base]));
    fs::write(path.join("target"), "target").expect("target file");
    assert!(git(path, &["add", "target"]));
    assert!(git(path, &["commit", "-qm", "target"]));
    let target = rev(repo, "HEAD");
    assert!(git(
        path,
        &["update-ref", "refs/remotes/origin/main", &target]
    ));
}

fn create_pr_branch(path: &Path, base: &str) {
    assert!(git(path, &["checkout", "-qb", "feat/child", base]));
    create_pr_hooks(path);
    fs::write(path.join("tracked"), "child").expect("child change");
    assert!(git(path, &["add", ".githooks", "tracked"]));
    assert!(git(path, &["commit", "-qm", "child"]));
}

fn create_pr_hooks(path: &Path) {
    fs::write(
        path.join(".githooks/post-rewrite"),
        "#!/bin/sh\nrm -f ignored-data\nprintf ran > marker\n",
    )
    .expect("PR hook");
    executable(&path.join(".githooks/post-rewrite"));
    fs::write(
        path.join(".githooks/pre-push"),
        "#!/bin/sh\nprintf pre-push >> marker\n",
    )
    .expect("PR pre-push hook");
    executable(&path.join(".githooks/pre-push"));
    fs::write(
        path.join(".githooks/reference-transaction"),
        "#!/bin/sh\nprintf reference-transaction >> marker\n",
    )
    .expect("PR reference transaction hook");
    executable(&path.join(".githooks/reference-transaction"));
}

struct HookGit {
    inner: NoNetworkGit,
    bare_origin: std::path::PathBuf,
}

impl Git for HookGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let is_push = args.iter().any(|arg| arg == "push");
        if !is_push && !args.iter().any(|arg| arg == "rebase") {
            return self.inner.run_os(args);
        }
        let args = if is_push {
            args.iter()
                .map(|arg| {
                    if arg == "origin" {
                        self.bare_origin.as_os_str().to_os_string()
                    } else {
                        arg.clone()
                    }
                })
                .collect::<Vec<_>>()
        } else {
            args.to_vec()
        };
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
