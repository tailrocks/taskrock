#![cfg(unix)]

use std::{cell::RefCell, ffi::OsString, fs, path::Path};

use crate::{gh::FakeGh, scratch::Scratch};

use super::super::{Git, Output};
use super::real_git::{Repo, isolated};
use super::support::{is_command, link};

#[test]
fn non_utf8_changed_path_that_exists_as_local_file_is_refused_by_metadata() {
    use std::os::unix::ffi::OsStringExt;

    let folder = Scratch::new("restack-non-utf8").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    fs::write(path.join("base"), "base").expect("base");
    assert!(git(&path, &["add", "base"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "target"]));
    let name = OsString::from_vec(b"local-\xff".to_vec());
    if fs::write(path.join(&name), "target").is_err() {
        eprintln!("skipping: filesystem rejects non-UTF-8 names");
        return;
    }
    assert!(git_add_os(&path, &name));
    assert!(git(&path, &["commit", "-qm", "target"]));
    assert!(git(&path, &["checkout", "-q", &base]));
    if fs::write(path.join(&name), "local file").is_err() {
        eprintln!("skipping: filesystem rejects non-UTF-8 names");
        return;
    }
    let changed = super::super::changed_paths(&repo, &base, &base, "target").expect("changed");
    assert!(
        changed
            .windows(b"local-\xff".len())
            .any(|bytes| bytes == b"local-\xff")
    );
    let ignored = repo
        .run(&[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ])
        .expect("ignored paths");
    assert_eq!(ignored.text, "");
    let error = super::super::refuse_ignored_collisions(&repo, &path, &changed)
        .expect_err("non-UTF-8 local path collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn tracked_symlink_parent_refuses_before_rebase() {
    let folder = Scratch::new("restack-symlink-parent").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    create_base_with_link(&path);
    let base = rev(&repo, "HEAD");
    let old = create_child_branch(&path, &repo, &base);
    let target = create_target_with_link_directory(&path, &repo, &base);
    assert!(git(
        &path,
        &["update-ref", "refs/remotes/origin/main", &target]
    ));
    assert!(git(&path, &["checkout", "-q", "feat/child"]));
    assert!(git(
        &path,
        &["remote", "add", "origin", "https://github.com/o/r"]
    ));
    assert!(
        path.join("link")
            .symlink_metadata()
            .expect("link")
            .file_type()
            .is_symlink()
    );
    let response = include_str!("../../../../fixtures/pull-restack-open.json")
        .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{old}\""));
    let gh = FakeGh::new().ok("pulls/5", &response);
    let git = NoNetworkGit::new(repo);
    let error = super::super::run(&gh, &link(), Some(&base), &git).expect_err("symlink parent");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "rebase"))
    );
}

#[test]
fn reserved_symlink_parent_refuses_as_invalid_path() {
    let folder = Scratch::new("restack-reserved-symlink").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    let target = path.join("elsewhere");
    fs::create_dir(&target).expect("symlink target directory");
    std::os::unix::fs::symlink(&target, path.join("CON")).expect("reserved symlink");

    let error = super::super::refuse_ignored_collisions(&repo, &path, b"CON/x\0")
        .expect_err("reserved path must be refused");
    assert!(
        error
            .to_string()
            .contains("invalid path changed by the target branch"),
        "{error}"
    );
}

fn create_base_with_link(path: &Path) {
    fs::create_dir(path.join("inside")).expect("inside directory");
    fs::write(path.join("inside/original"), "inside").expect("inside file");
    std::os::unix::fs::symlink("inside", path.join("link")).expect("symlink");
    assert!(git(path, &["add", "inside/original", "link"]));
    assert!(git(path, &["commit", "-qm", "base"]));
}

fn create_child_branch(path: &Path, repo: &Repo, base: &str) -> String {
    assert!(git(path, &["checkout", "-qb", "feat/child", base]));
    fs::write(path.join("child"), "child").expect("child file");
    assert!(git(path, &["add", "child"]));
    assert!(git(path, &["commit", "-qm", "child"]));
    rev(repo, "HEAD")
}

fn create_target_with_link_directory(path: &Path, repo: &Repo, base: &str) -> String {
    assert!(git(path, &["checkout", "-qb", "target", base]));
    assert!(git(path, &["rm", "-q", "link"]));
    fs::create_dir(path.join("link")).expect("replacement directory");
    fs::write(path.join("link/changed"), "target").expect("target path");
    assert!(git(path, &["add", "link/changed"]));
    assert!(git(path, &["commit", "-qm", "target"]));
    rev(repo, "HEAD")
}

fn init(path: &Path) {
    assert!(git(path, &["init", "-q"]));
    assert!(git(path, &["config", "user.email", "test@example.com"]));
    assert!(git(path, &["config", "user.name", "Test"]));
}

fn git(path: &Path, args: &[&str]) -> bool {
    isolated()
        .arg("-C")
        .arg(path)
        .args(args)
        .status()
        .is_ok_and(|status| status.success())
}

fn git_add_os(path: &Path, name: &std::ffi::OsStr) -> bool {
    isolated()
        .arg("-C")
        .arg(path)
        .args(["add", "-f", "--"])
        .arg(name)
        .status()
        .is_ok_and(|status| status.success())
}

fn rev(repo: &Repo, name: &str) -> String {
    repo.run(&["rev-parse", name])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}

pub(super) struct NoNetworkGit {
    repo: Repo,
    calls: RefCell<Vec<String>>,
}

impl NoNetworkGit {
    pub(super) fn new(repo: Repo) -> Self {
        Self {
            repo,
            calls: RefCell::new(Vec::new()),
        }
    }

    fn record(&self, args: &[&str]) -> bool {
        self.calls.borrow_mut().push(args.join(" "));
        args.contains(&"fetch")
    }
}

impl Git for NoNetworkGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        if self.record(args) {
            return Ok(Output {
                success: true,
                text: String::new(),
            });
        }
        self.repo.run(args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let values: Result<Vec<_>, _> = args
            .iter()
            .map(|arg| {
                arg.to_str()
                    .ok_or_else(|| "non-UTF-8 Git argument".to_owned())
            })
            .collect();
        let values = values?;
        if self.record(&values) {
            return Ok(Output {
                success: true,
                text: String::new(),
            });
        }
        self.repo.run_os(args)
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        let values: Result<Vec<_>, _> = args
            .iter()
            .map(|arg| {
                arg.to_str()
                    .ok_or_else(|| "non-UTF-8 Git argument".to_owned())
            })
            .collect();
        if self.record(&values?) {
            return Ok((true, Vec::new()));
        }
        self.repo.run_os_bytes(args)
    }
}
