use std::fs;

use super::super::tests::real_git::{git, rev};
use super::super::tests::transient_submodule::initialized_submodule;
use super::super::{Git, Output};

struct MergeDiff;

impl Git for MergeDiff {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        if args.first() == Some(&"rev-list") {
            return Ok(Output {
                success: true,
                text: "merge\n".into(),
            });
        }
        let has_parent_diffs = args.contains(&"-m");
        Ok(Output {
            success: true,
            text: if has_parent_diffs {
                ":160000 100644 0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 T\0child\0".into()
            } else {
                String::new()
            },
        })
    }
}

#[test]
fn per_commit_type_guard_requests_each_merge_parent() {
    let error = super::super::submodule_ranges::refuse_type_changes(
        &MergeDiff, "base", "base", "tip", b"child",
    )
    .expect_err("merge parent type change must be refused");
    assert!(error.to_string().contains("non-gitlink"), "{error}");
}

#[test]
fn default_merge_replacing_submodule_with_file_is_refused() {
    let (_folder, root, repo, parent) = initialized_submodule();
    assert!(git(&root, &["checkout", "-qb", "side"]));
    fs::write(root.join("unrelated"), "side change").expect("unrelated file");
    assert!(git(&root, &["add", "unrelated"]));
    assert!(git(&root, &["commit", "-qm", "unrelated side change"]));
    let side = rev(&repo, "HEAD");

    assert!(git(&root, &["checkout", "-q", &parent]));
    assert!(git(&root, &["checkout", "-qb", "evil-merge"]));
    assert!(git(&root, &["merge", "--no-ff", "--no-commit", &side]));
    assert!(git(&root, &["rm", "--cached", "child"]));
    fs::remove_dir_all(root.join("child")).expect("remove initialized submodule");
    fs::write(root.join("child"), "regular file").expect("replacement file");
    assert!(git(&root, &["add", "child"]));
    assert!(git(
        &root,
        &["commit", "-qm", "evil merge replaces submodule"]
    ));
    let merge = rev(&repo, "HEAD");
    let default_tip = merge;
    let raw = repo
        .run(&[
            "diff-tree",
            "--no-commit-id",
            "-r",
            "-m",
            "--no-renames",
            "--raw",
            "-z",
            &default_tip,
        ])
        .expect("parent diffs");
    let records: Vec<_> = raw
        .text
        .as_bytes()
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .collect();
    assert!(records.chunks(2).any(|record| record.len() == 2
        && record[1] == b"child"
        && super::super::submodule_ranges::raw_modes_are_not_gitlinks(record[0])));

    assert!(git(&root, &["checkout", "-q", &parent]));
    fs::write(root.join("child/secret"), "keep me").expect("ignored secret");
    let error = super::super::refuse_changed_submodule_edits(
        &repo,
        &parent,
        &parent,
        &default_tip,
        b"child\0",
    )
    .expect_err("merge replacing submodule with a file must be refused");
    assert!(error.to_string().contains("non-gitlink"), "{error}");
    assert_eq!(
        fs::read_to_string(root.join("child/secret")).expect("secret remains"),
        "keep me"
    );
}
