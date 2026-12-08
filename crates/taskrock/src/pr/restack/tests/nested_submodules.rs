use std::{fs, path::Path};

use crate::scratch::Scratch;

use super::real_git::{Repo, git, init, isolated, rev};

#[test]
fn hidden_edit_in_nested_submodule_refuses_replacement() {
    let folder = Scratch::new("restack-nested-hidden-submodule").expect("scratch folder");
    let root = folder.path().join("super");
    let nested_source = folder.path().join("nested-source");
    let child_source = folder.path().join("child-source");
    fs::create_dir(&nested_source).expect("nested source");
    init(&nested_source);
    fs::write(nested_source.join("secret"), "original").expect("secret");
    assert!(git(&nested_source, &["add", "secret"]));
    assert!(git(&nested_source, &["commit", "-qm", "nested base"]));

    fs::create_dir(&child_source).expect("child source");
    init(&child_source);
    add_submodule(&child_source, "../nested-source", "nested");
    assert!(git(&child_source, &["add", ".gitmodules", "nested"]));
    assert!(git(&child_source, &["commit", "-qm", "child base"]));

    fs::create_dir(&root).expect("parent repo");
    init(&root);
    add_submodule(&root, "../child-source", "child");
    assert!(git(&root, &["add", ".gitmodules", "child"]));
    assert!(git(&root, &["commit", "-qm", "base"]));
    assert!(
        isolated()
            .arg("-C")
            .arg(&root)
            .args([
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "update",
                "--init",
                "--recursive"
            ])
            .status()
            .is_ok_and(|status| status.success())
    );
    let repo = Repo(root.clone());
    let base = rev(&repo, "HEAD");
    assert!(git(&root, &["checkout", "-qb", "target"]));
    assert!(git(&root, &["rm", "-f", "child"]));
    fs::write(root.join("child"), "replacement").expect("replacement file");
    assert!(git(&root, &["add", "child"]));
    assert!(git(&root, &["commit", "-qm", "replace child"]));
    let target = rev(&repo, "HEAD");
    assert!(git(&root, &["checkout", "-q", "--detach", &base]));
    assert!(
        isolated()
            .arg("-C")
            .arg(&root)
            .args([
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "update",
                "--init",
                "--recursive"
            ])
            .status()
            .is_ok_and(|status| status.success())
    );
    fs::write(root.join("child/nested/secret"), "hidden edit").expect("hidden edit");
    assert!(git(
        &root.join("child/nested"),
        &["update-index", "--assume-unchanged", "secret"]
    ));

    let error =
        super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
            .expect_err("nested hidden edit must be refused");
    assert!(
        error.to_string().contains("hidden tracked changes"),
        "{error}"
    );
    assert_eq!(
        fs::read_to_string(root.join("child/nested/secret")).expect("nested file"),
        "hidden edit"
    );
}

fn add_submodule(root: &Path, source: &str, path: &str) {
    assert!(
        isolated()
            .arg("-C")
            .arg(root)
            .args([
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                source,
                path
            ])
            .status()
            .is_ok_and(|status| status.success())
    );
}
