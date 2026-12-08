use std::{fs, path::Path};

use crate::scratch::Scratch;

use super::super::Git;
use super::real_git::{Repo, isolated};
use super::support::{Script, gh, link};

#[test]
fn missing_onto_from_refuses_before_git_mutation() {
    let git = Script {
        replies: std::cell::RefCell::new(Vec::new()),
        calls: std::cell::RefCell::new(Vec::new()),
        invocations: std::cell::RefCell::new(Vec::new()),
    };
    assert!(super::super::run(&gh(), &link(), None, &git).is_err());
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn changed_ancestor_of_ignored_entry_is_refused() {
    let (folder, repo) = repository("restack-review-ancestor");
    let path = folder.path();
    fs::write(path.join(".gitignore"), "dir/cache\n").expect("ignore rule");
    fs::create_dir_all(path.join("dir")).expect("tracked directory");
    fs::write(path.join("dir/keep"), "tracked").expect("tracked child");
    git(path, &["add", ".gitignore", "dir/keep"]);
    commit(path, "base");
    fs::create_dir_all(path.join("dir")).expect("directory");
    fs::write(path.join("dir/cache"), "local").expect("ignored entry");
    let ignored = repo
        .run_bytes(&[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ])
        .expect("ignored inventory");
    assert!(super::super::paths::ignored_collision(
        b"dir",
        &ignored
            .1
            .split(|byte| *byte == 0)
            .filter(|entry| !entry.is_empty())
            .collect::<Vec<_>>(),
    ));
    let error = super::super::refuse_ignored_collisions(&repo, path, b"dir\0")
        .expect_err("changed ancestor must be refused");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn assume_unchanged_local_edit_on_replayed_path_is_refused() {
    let (folder, repo) = repository("restack-review-hidden");
    let path = folder.path();
    fs::write(path.join("file"), "base\n").expect("file");
    git(path, &["add", "file"]);
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    fs::write(path.join("file"), "target\n").expect("target file");
    commit(path, "target");
    let target = rev(&repo);
    git(path, &["checkout", "-q", &base]);
    git(path, &["checkout", "-q", &target]);
    fs::write(path.join("file"), "local secret\n").expect("local edit");
    git(path, &["update-index", "--assume-unchanged", "file"]);
    let error = super::super::paths::refuse_hidden_tracked_edits(&repo, &base, &target)
        .expect_err("hidden tracked edit must be refused");
    assert!(error.to_string().contains("file"), "{error}");
}

#[test]
fn unrelated_assume_unchanged_local_edit_is_refused_before_mutation() {
    let (folder, repo) = repository("restack-review-hidden-unrelated");
    let path = folder.path();
    fs::write(path.join("replayed"), "base\n").expect("replayed file");
    fs::write(path.join("unrelated"), "committed\n").expect("unrelated file");
    git(path, &["add", "replayed", "unrelated"]);
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    fs::write(path.join("replayed"), "target\n").expect("target file");
    commit(path, "target");
    let target = rev(&repo);
    fs::write(path.join("unrelated"), "local secret\n").expect("local edit");
    git(path, &["update-index", "--assume-unchanged", "unrelated"]);

    let error = super::super::paths::refuse_hidden_tracked_edits(&repo, &base, &target)
        .expect_err("unrelated hidden tracked edit must be refused");
    assert!(error.to_string().contains("unrelated"), "{error}");
    assert_eq!(rev(&repo), target);
    assert_eq!(
        fs::read(path.join("unrelated")).expect("local file"),
        b"local secret\n"
    );
}

#[test]
fn assume_unchanged_clean_crlf_file_on_replayed_path_is_allowed() {
    let (folder, repo) = repository("restack-review-clean-crlf");
    let path = folder.path();
    git(path, &["config", "core.autocrlf", "true"]);
    git(
        path,
        &["config", "filter.fixture.clean", "sed 's/worktree/blob/'"],
    );
    git(
        path,
        &["config", "filter.fixture.smudge", "sed 's/blob/worktree/'"],
    );
    fs::write(path.join(".gitattributes"), "file filter=fixture\n").expect("attributes");
    fs::write(path.join("file"), "base-worktree\n").expect("file");
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    fs::write(path.join("file"), "target-worktree\n").expect("target file");
    commit(path, "target");
    let target = rev(&repo);
    git(path, &["checkout", "-q", &base]);
    git(path, &["checkout", "-q", &target]);
    let worktree = fs::read(path.join("file")).expect("checked out file");
    assert_eq!(worktree, b"target-worktree\r\n");
    git(path, &["update-index", "--assume-unchanged", "file"]);
    let filtered = repo
        .run(&["hash-object", "--filters", "--path=file", "--", "file"])
        .expect("filtered hash");
    let expected = repo
        .run(&["rev-parse", &format!("{target}:file")])
        .expect("target blob hash");
    assert!(filtered.success, "filtered hash failed: {}", filtered.text);
    assert!(
        expected.success,
        "target blob lookup failed: {}",
        expected.text
    );
    assert_eq!(filtered.text.trim(), expected.text.trim());
    let marked = repo.run_bytes(&["ls-files", "-v", "-z"]);
    assert!(marked.is_ok_and(|(_, entries)| {
        entries
            .split(|byte| *byte == 0)
            .any(|entry| entry == b"h file")
    }));
    super::super::paths::refuse_hidden_tracked_edits(&repo, &base, &target)
        .expect("clean filtered file must not be refused");
}

#[cfg(unix)]
#[test]
fn assume_unchanged_mode_edit_is_refused_before_mutation() {
    use std::os::unix::fs::PermissionsExt;

    let (folder, repo) = repository("restack-review-hidden-mode");
    let path = folder.path();
    fs::write(path.join("replayed"), "base\n").expect("replayed file");
    fs::write(path.join("unrelated"), "stable\n").expect("unrelated file");
    git(path, &["add", "replayed", "unrelated"]);
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    fs::write(path.join("replayed"), "target\n").expect("target file");
    commit(path, "target");
    let target = rev(&repo);
    fs::set_permissions(path.join("unrelated"), fs::Permissions::from_mode(0o755))
        .expect("chmod unrelated file");
    git(path, &["update-index", "--assume-unchanged", "unrelated"]);

    let error = super::super::paths::refuse_hidden_tracked_edits(&repo, &base, &target)
        .expect_err("hidden mode edit must be refused");
    assert!(error.to_string().contains("unrelated"), "{error}");
    assert_eq!(rev(&repo), target);
    assert_eq!(
        fs::metadata(path.join("unrelated"))
            .expect("local file")
            .permissions()
            .mode()
            & 0o777,
        0o755
    );
}

#[cfg(unix)]
#[test]
fn assume_unchanged_symlink_compares_link_text() {
    use std::os::unix::fs::symlink;

    let (folder, repo) = repository("restack-review-hidden-symlink");
    let path = folder.path();
    fs::write(path.join("original"), "original").expect("referent");
    symlink("original", path.join("link")).expect("symlink");
    git(path, &["add", "original", "link"]);
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    fs::write(path.join("other"), "original").expect("matching referent content");
    git(path, &["add", "other"]);
    commit(path, "target");
    let target = rev(&repo);
    fs::remove_file(path.join("link")).expect("remove old symlink");
    symlink("other", path.join("link")).expect("changed link");
    git(path, &["update-index", "--assume-unchanged", "link"]);
    let error = super::super::paths::refuse_hidden_tracked_edits(&repo, &base, &target)
        .expect_err("changed symlink target must be detected");
    assert!(error.to_string().contains("link"), "{error}");
}

#[test]
fn sparse_checkout_absent_skip_worktree_path_is_allowed() {
    let (folder, repo) = repository("restack-review-sparse-absent");
    let path = folder.path();
    fs::create_dir_all(path.join("inside")).expect("inside directory");
    fs::create_dir_all(path.join("outside")).expect("outside directory");
    fs::write(path.join("inside/file"), "base\n").expect("inside file");
    fs::write(path.join("outside/file"), "base\n").expect("outside file");
    git(path, &["add", "inside/file", "outside/file"]);
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    fs::write(path.join("outside/file"), "target\n").expect("target outside file");
    commit(path, "target");
    let target = rev(&repo);
    git(path, &["checkout", "-q", &base]);
    git(path, &["sparse-checkout", "init", "--cone"]);
    git(path, &["sparse-checkout", "set", "inside"]);
    assert!(!path.join("outside/file").exists());
    let status = repo.run(&["status", "--porcelain"]).expect("status");
    assert!(status.success, "git status failed: {}", status.text);
    assert!(
        status.text.is_empty(),
        "unexpected dirty status: {}",
        status.text
    );

    super::super::paths::refuse_hidden_tracked_edits(&repo, &base, &target)
        .expect("absent skip-worktree file is clean");
}

#[test]
fn patch_verification_includes_gitlinks_ignored_by_gitmodules() {
    let (folder, repo) = repository("restack-review-submodule");
    let path = folder.path();
    fs::write(
        path.join(".gitmodules"),
        "[submodule \"child\"]\n path = child\n url = x\n ignore = all\n",
    )
    .expect("gitmodules");
    git(path, &["add", ".gitmodules"]);
    git(
        path,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            "160000,1111111111111111111111111111111111111111,child",
        ],
    );
    commit(path, "base");
    let base = rev(&repo);
    git(path, &["checkout", "-qb", "target"]);
    git(
        path,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            "160000,2222222222222222222222222222222222222222,child",
        ],
    );
    git(path, &["commit", "-qm", "target"]);
    let target = rev(&repo);
    let raw_change = super::super::patch(&repo, &target).expect("raw patch");
    assert!(raw_change.contains("child"), "{raw_change}");
    assert_ne!(base, target);
}

fn repository(name: &str) -> (Scratch, Repo) {
    let folder = Scratch::new(name).expect("scratch folder");
    let path = folder.path().to_path_buf();
    git(&path, &["init", "-q"]);
    git(&path, &["config", "user.email", "test@example.com"]);
    git(&path, &["config", "user.name", "Test"]);
    (folder, Repo(path))
}

fn git(path: &Path, args: &[&str]) {
    assert!(
        isolated()
            .arg("-C")
            .arg(path)
            .args(args)
            .status()
            .is_ok_and(|s| s.success()),
        "git {args:?}"
    );
}

fn commit(path: &Path, message: &str) {
    git(path, &["add", "-A"]);
    git(path, &["commit", "-qm", message]);
}

fn rev(repo: &Repo) -> String {
    repo.run(&["rev-parse", "HEAD"])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}
