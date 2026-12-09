use std::{fs, path::Path};

use crate::scratch::Scratch;

use super::real_git::{Repo, isolated};
use super::support::{Script, gh, link};

#[test]
fn missing_onto_from_refuses_before_git_mutation() {
    let git = Script::with(Vec::new());
    assert!(super::super::run(&gh(), &link(), None, &git).is_err());
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn patch_verification_includes_gitlinks_ignored_by_gitmodules() {
    let folder = Scratch::new("restack-review-submodule").expect("scratch folder");
    let path = folder.path();
    let repo = Repo(path.to_path_buf());
    git(path, &["init", "-q"]);
    git(path, &["config", "user.email", "test@example.com"]);
    git(path, &["config", "user.name", "Test"]);
    fs::write(
        path.join(".gitmodules"),
        "[submodule \"child\"]\n path = child\n url = x\n ignore = all\n",
    )
    .expect("gitmodules");
    git(path, &["add", ".gitmodules"]);
    let gitlink = |sha: &str| format!("160000,{sha},child");
    git(
        path,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &gitlink(&"1".repeat(40)),
        ],
    );
    git(path, &["commit", "-qm", "base"]);
    let base = super::real_git::rev(&repo, "HEAD");
    git(
        path,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &gitlink(&"2".repeat(40)),
        ],
    );
    git(path, &["commit", "-qm", "target"]);
    let target = super::real_git::rev(&repo, "HEAD");
    let raw_change = super::super::patch(&repo, &target).expect("raw patch");
    assert!(raw_change.contains("child"), "{raw_change}");
    assert_ne!(base, target);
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
