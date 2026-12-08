use std::fs;

use crate::scratch::Scratch;

use super::super::Git;
use super::real_git::{Repo, git, init, isolated, rev};

#[test]
fn replace_then_restore_submodule_refuses_and_preserves_ignored_file() {
    let (_folder, root, repo, parent) = initialized_submodule();
    let gitlink = submodule_oid(&repo, &parent);
    let replace = replace_with_file(&root, &repo, &parent);

    assert!(git(&root, &["read-tree", &replace]));
    assert!(git(&root, &["update-index", "--force-remove", "child"]));
    assert!(git(
        &root,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &format!("160000,{gitlink},child")
        ]
    ));
    let restore_tree = repo
        .run(&["write-tree"])
        .expect("restore tree")
        .text
        .trim()
        .to_owned();
    let old = commit_tree(&root, &restore_tree, &replace, "restore submodule");
    assert!(git(&root, &["update-ref", "refs/heads/old", &old]));
    assert!(git(&root, &["read-tree", &old]));
    fs::write(root.join("child/secret"), "keep me").expect("ignored secret");

    let error =
        super::super::refuse_changed_submodule_edits(&repo, &parent, &old, &parent, b"child\0")
            .expect_err("transient non-gitlink path must be refused");
    assert!(error.to_string().contains("non-gitlink"), "{error}");
    assert_eq!(
        fs::read_to_string(root.join("child/secret")).expect("secret remains"),
        "keep me"
    );
}

#[test]
fn replace_without_restore_refuses_and_preserves_ignored_file() {
    let (_folder, root, repo, parent) = initialized_submodule();
    let replace = replace_with_file(&root, &repo, &parent);
    assert!(git(&root, &["update-ref", "refs/heads/old", &replace]));
    assert!(git(&root, &["read-tree", &replace]));
    fs::write(root.join("child/secret"), "keep me").expect("ignored secret");

    let error =
        super::super::refuse_changed_submodule_edits(&repo, &parent, &replace, &parent, b"child\0")
            .expect_err("non-gitlink path must be refused");
    assert!(error.to_string().contains("non-gitlink"), "{error}");
    assert_eq!(
        fs::read_to_string(root.join("child/secret")).expect("secret remains"),
        "keep me"
    );
}

pub(super) fn initialized_submodule() -> (Scratch, std::path::PathBuf, Repo, String) {
    let folder = Scratch::new("restack-transient-submodule").expect("scratch folder");
    let source = folder.path().join("source");
    fs::create_dir(&source).expect("submodule source");
    init(&source);
    fs::write(source.join(".gitignore"), "secret\n").expect("ignore file");
    fs::write(source.join("tracked"), "tracked").expect("tracked file");
    assert!(git(&source, &["add", ".gitignore", "tracked"]));
    assert!(git(&source, &["commit", "-qm", "submodule base"]));

    let root = folder.path().join("super");
    fs::create_dir(&root).expect("superproject");
    init(&root);
    let add = isolated()
        .arg("-C")
        .arg(&root)
        .args([
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            "../source",
            "child",
        ])
        .status()
        .expect("add submodule");
    assert!(add.success());
    assert!(git(&root, &["add", ".gitmodules", "child"]));
    assert!(git(&root, &["commit", "-qm", "base"]));
    let repo = Repo(root.clone());
    let parent = rev(&repo, "HEAD");
    (folder, root, repo, parent)
}

fn replace_with_file(root: &std::path::Path, repo: &Repo, parent: &str) -> String {
    assert!(git(root, &["update-index", "--force-remove", "child"]));
    let blob = hash_blob(root, b"temporary file");
    assert!(git(
        root,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &format!("100644,{blob},child"),
        ]
    ));
    let tree = repo
        .run(&["write-tree"])
        .expect("replace tree")
        .text
        .trim()
        .to_owned();
    commit_tree(root, &tree, parent, "replace submodule")
}

fn submodule_oid(repo: &Repo, revision: &str) -> String {
    repo.run(&["ls-tree", revision, "child"])
        .expect("gitlink")
        .text
        .split_whitespace()
        .nth(2)
        .expect("gitlink object id")
        .to_owned()
}

fn hash_blob(root: &std::path::Path, contents: &[u8]) -> String {
    let output = isolated()
        .arg("-C")
        .arg(root)
        .args(["hash-object", "-w", "--stdin"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .and_then(|mut child| {
            use std::io::Write;
            child.stdin.take().expect("stdin").write_all(contents)?;
            child.wait_with_output()
        })
        .expect("hash blob");
    assert!(output.status.success());
    String::from_utf8_lossy(&output.stdout).trim().to_owned()
}

fn commit_tree(root: &std::path::Path, tree: &str, parent: &str, message: &str) -> String {
    let output = isolated()
        .arg("-C")
        .arg(root)
        .args(["commit-tree", tree, "-p", parent, "-m", message])
        .env("GIT_AUTHOR_NAME", "Test")
        .env("GIT_AUTHOR_EMAIL", "test@example.com")
        .env("GIT_COMMITTER_NAME", "Test")
        .env("GIT_COMMITTER_EMAIL", "test@example.com")
        .output()
        .expect("commit tree");
    assert!(output.status.success());
    String::from_utf8_lossy(&output.stdout).trim().to_owned()
}
