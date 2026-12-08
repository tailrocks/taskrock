use std::{
    fs,
    path::{Path, PathBuf},
};

use crate::scratch::Scratch;

use super::super::{Git, Output};
use super::real_git::{Repo, git, init, isolated, rev};

struct IgnoredListing<'a> {
    repo: &'a Repo,
    entries: &'a [u8],
}

impl Git for IgnoredListing<'_> {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        if args
            == [
                "ls-files",
                "-z",
                "--others",
                "--ignored",
                "--exclude-standard",
                "--directory",
            ]
        {
            return Ok(Output {
                success: true,
                text: String::from_utf8_lossy(self.entries).into_owned(),
            });
        }
        self.repo.run(args)
    }
}

#[test]
fn configured_case_insensitive_ignored_path_collision_is_refused() {
    let folder = Scratch::new("restack-configured-case").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    assert!(git(&path, &["config", "core.ignorecase", "true"]));
    fs::write(path.join(".gitignore"), ".env\n").expect("ignore rule");
    assert!(git(&path, &["add", ".gitignore"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");
    assert!(git(&path, &["checkout", "-qb", "target"]));
    fs::write(path.join(".ENV"), "target").expect("target path");
    assert!(git(&path, &["add", "-f", ".ENV"]));
    assert!(git(&path, &["commit", "-qm", "target"]));
    assert!(git(&path, &["checkout", "-q", "--detach", &base]));
    let changed = super::super::changed_paths(&repo, &base, &base, "target").expect("paths");
    let listing = IgnoredListing {
        repo: &repo,
        entries: b".env\0",
    };
    let error = super::super::refuse_ignored_collisions(&listing, &path, &changed)
        .expect_err("configured case-insensitive path collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn configured_ignorecase_refuses_nfc_nfd_latin_collision() {
    let folder = Scratch::new("restack-normalized-name").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    assert!(git(&path, &["config", "core.ignorecase", "true"]));
    let listing = IgnoredListing {
        repo: &repo,
        entries: "caf\u{e9}.txt\0".as_bytes(),
    };
    let error =
        super::super::refuse_ignored_collisions(&listing, &path, "cafe\u{301}.txt\0".as_bytes())
            .expect_err("NFC and NFD Latin names collide");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn configured_precompose_refuses_nfc_parent_of_ignored_nfd_child() {
    let folder = Scratch::new("restack-precompose-prefix").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    assert!(git(&path, &["config", "core.precomposeunicode", "true"]));
    let listing = IgnoredListing {
        repo: &repo,
        entries: "cafe\u{301}/child\0".as_bytes(),
    };
    let error = super::super::refuse_ignored_collisions(&listing, &path, "caf\u{e9}\0".as_bytes())
        .expect_err("NFC parent collides with NFD ignored child");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn configured_ignorecase_refuses_case_folded_parent_of_ignored_child() {
    let folder = Scratch::new("restack-ignorecase-prefix").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    assert!(git(&path, &["config", "core.ignorecase", "true"]));
    let listing = IgnoredListing {
        repo: &repo,
        entries: b"dir/x\0",
    };
    let error = super::super::refuse_ignored_collisions(&listing, &path, b"DIR\0")
        .expect_err("case-folded parent collides with ignored child");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn configured_ignorecase_allows_distinct_parent_name() {
    let folder = Scratch::new("restack-ignorecase-distinct-prefix").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    assert!(git(&path, &["config", "core.ignorecase", "true"]));
    let listing = IgnoredListing {
        repo: &repo,
        entries: b"dir/x\0",
    };
    super::super::refuse_ignored_collisions(&listing, &path, b"dir2\0")
        .expect("different component names do not collide");
}

#[test]
fn distinct_non_ascii_names_are_allowed_with_precompose_enabled() {
    let folder = Scratch::new("restack-distinct-normalized-name").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    assert!(git(&path, &["config", "core.precomposeunicode", "true"]));
    let listing = IgnoredListing {
        repo: &repo,
        entries: "na\u{ef}ve.txt\0".as_bytes(),
    };
    super::super::refuse_ignored_collisions(&listing, &path, "caf\u{e9}.txt\0".as_bytes())
        .expect("different Unicode names do not collide");
}

#[test]
fn tracked_directory_replaced_by_file_is_not_an_ignored_collision() {
    let folder = Scratch::new("restack-tracked-directory").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    fs::create_dir_all(path.join("dir")).expect("tracked directory");
    fs::write(path.join("dir/file"), "tracked").expect("tracked child");
    assert!(git(&path, &["add", "dir/file"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    super::super::refuse_ignored_collisions(&repo, &path, b"dir\0")
        .expect("tracked descendants represent the directory");
}

#[test]
fn changed_submodule_with_a_dirty_tracked_file_is_refused() {
    let (_folder, repo, root, base, target) = submodule_fixture("restack-dirty-submodule", false);
    fs::write(root.join("child/tracked"), "local edit").expect("dirty tracked file");
    let error =
        super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
            .expect_err("dirty tracked submodule file");
    assert!(
        error.to_string().contains("modified or untracked"),
        "{error}"
    );
}

#[test]
fn changed_submodule_with_hidden_tracked_edit_is_refused() {
    let (_folder, repo, root, base, target) = submodule_fixture("restack-hidden-submodule", false);
    fs::write(root.join("child/tracked"), "hidden local edit").expect("hidden edit");
    assert!(git(
        &root.join("child"),
        &["update-index", "--assume-unchanged", "tracked"]
    ));
    let error =
        super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
            .expect_err("hidden tracked submodule edit");
    assert!(
        error.to_string().contains("hidden tracked changes"),
        "{error}"
    );
}

#[test]
fn changed_submodule_with_absent_skip_worktree_file_is_allowed() {
    let (_folder, repo, root, base, target) = submodule_fixture("restack-sparse-submodule", false);
    assert!(git(
        &root.join("child"),
        &["update-index", "--skip-worktree", "tracked"]
    ));
    fs::remove_file(root.join("child/tracked")).expect("remove sparse file");
    super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
        .expect("absent skip-worktree file is clean");
}

#[cfg(unix)]
#[test]
fn changed_submodule_with_hidden_executable_bit_change_is_refused() {
    use std::os::unix::fs::PermissionsExt;

    let (_folder, repo, root, base, target) =
        submodule_fixture("restack-hidden-submodule-mode", false);
    assert!(git(
        &root.join("child"),
        &["config", "core.fileMode", "true"]
    ));
    assert!(git(
        &root.join("child"),
        &["update-index", "--assume-unchanged", "tracked"]
    ));
    let file = root.join("child/tracked");
    let mut permissions = fs::metadata(&file).expect("file metadata").permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&file, permissions).expect("set executable bit");
    let error =
        super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
            .expect_err("hidden executable bit change");
    assert!(
        error.to_string().contains("hidden tracked changes"),
        "{error}"
    );
}

#[test]
fn changed_submodule_with_an_untracked_nonignored_file_is_refused() {
    let (_folder, repo, root, base, target) =
        submodule_fixture("restack-untracked-submodule", false);
    fs::write(root.join("child/local"), "untracked").expect("untracked file");
    let error =
        super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
            .expect_err("untracked non-ignored submodule file");
    assert!(
        error.to_string().contains("modified or untracked"),
        "{error}"
    );
}

#[test]
fn clean_submodule_ignored_path_untouched_by_diff_is_allowed() {
    let (_folder, repo, root, base, target) = submodule_fixture("restack-clean-ignored", false);
    fs::create_dir_all(root.join("child/target")).expect("ignored directory");
    fs::write(root.join("child/target/local"), "ignored").expect("ignored file");
    assert_ignored_target(&root);
    super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
        .expect("ignored paths outside the submodule diff are safe");
}

fn assert_ignored_target(root: &Path) {
    let output = isolated()
        .arg("-C")
        .arg(root.join("child"))
        .args(["status", "--porcelain", "-z", "--ignored=matching"])
        .output()
        .expect("submodule status");
    assert!(output.status.success());
    assert!(output.stdout.windows(9).any(|entry| entry == b"!! target"));
}

#[test]
fn ignored_submodule_path_colliding_with_diff_is_refused() {
    let (_folder, repo, root, base, target) = submodule_fixture("restack-ignored-collision", true);
    fs::create_dir_all(root.join("child/target")).expect("ignored directory");
    fs::write(root.join("child/target/collision"), "ignored").expect("ignored collision");
    let error =
        super::super::refuse_changed_submodule_edits(&repo, &base, &base, &target, b"child\0")
            .expect_err("ignored path collides with a submodule change");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn unavailable_submodule_target_commit_is_refused_clearly() {
    let (_folder, repo, root, base, _target) =
        submodule_fixture("restack-missing-submodule-target", false);
    let missing = "1111111111111111111111111111111111111111";
    let cache_entry = format!("160000,{missing},child");
    assert!(git(&root, &["update-index", "--cacheinfo", &cache_entry]));
    assert!(git(&root, &["commit", "-qm", "unavailable gitlink"]));
    assert!(git(&root, &["branch", "unavailable"]));
    let error = super::super::refuse_changed_submodule_edits(
        &repo,
        &base,
        &base,
        "unavailable",
        b"child\0",
    )
    .expect_err("missing target commit");
    assert!(
        error
            .to_string()
            .contains("target commit is unavailable locally"),
        "{error}"
    );
}

#[test]
fn rollback_reset_preserves_assumed_unchanged_edit_with_recursive_submodules_config() {
    let (_folder, repo, root, base, _target) =
        submodule_fixture("restack-rollback-submodule", false);
    fs::write(root.join("ordinary"), "before").expect("ordinary file");
    assert!(git(&root, &["add", "ordinary"]));
    assert!(git(&root, &["commit", "-qm", "ordinary change"]));
    fs::write(root.join("child/tracked"), "hidden local edit").expect("hidden edit");
    assert!(git(
        &root.join("child"),
        &["update-index", "--assume-unchanged", "tracked"]
    ));
    assert!(git(&root, &["config", "submodule.recurse", "true"]));

    assert!(super::super::restore_if_clean(&repo, &base));

    assert_eq!(
        fs::read_to_string(root.join("child/tracked")).expect("submodule file"),
        "hidden local edit"
    );
}

fn submodule_fixture(name: &str, add_collision: bool) -> (Scratch, Repo, PathBuf, String, String) {
    let folder = Scratch::new(name).expect("scratch folder");
    let source = folder.path().join("source");
    fs::create_dir(&source).expect("submodule source");
    init(&source);
    fs::write(source.join(".gitignore"), "target/\n").expect("ignore rule");
    fs::write(source.join("tracked"), "base").expect("submodule file");
    assert!(git(&source, &["add", ".gitignore", "tracked"]));
    assert!(git(&source, &["commit", "-qm", "submodule base"]));
    let source_repo = Repo(source.clone());
    let old_commit = rev(&source_repo, "HEAD");
    let root = folder.path().join("super");
    fs::create_dir(&root).expect("superproject");
    init(&root);
    add_submodule(&root);
    assert!(git(&root, &["add", ".gitmodules", "child"]));
    assert!(git(&root, &["commit", "-qm", "base"]));
    let repo = Repo(root.clone());
    let base = rev(&repo, "HEAD");
    commit_submodule_target(&source, &root, add_collision);
    assert!(git(&root, &["add", "-f", "child"]));
    assert!(git(&root, &["commit", "-qm", "gitlink update"]));
    let target = rev(&repo, "HEAD");
    assert!(git(&root, &["checkout", "-q", "--detach", &base]));
    assert!(git(&root.join("child"), &["checkout", "-q", &old_commit]));
    (folder, repo, root, base, target)
}

fn add_submodule(root: &Path) {
    assert!(
        isolated()
            .arg("-C")
            .arg(root)
            .args([
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                "../source",
                "child"
            ])
            .status()
            .is_ok_and(|status| status.success())
    );
}

fn commit_submodule_target(source: &Path, root: &Path, add_collision: bool) {
    fs::write(source.join("tracked"), "new target content").expect("target update");
    assert!(git(source, &["add", "tracked"]));
    if add_collision {
        fs::create_dir(source.join("target")).expect("target path");
        fs::write(source.join("target/collision"), "target content").expect("target file");
        assert!(git(source, &["add", "-f", "target/collision"]));
    }
    assert!(git(source, &["commit", "-qm", "submodule update"]));
    let source_repo = Repo(source.to_path_buf());
    let new_commit = rev(&source_repo, "HEAD");
    assert!(
        isolated()
            .arg("-C")
            .arg(root.join("child"))
            .args(["fetch", "origin", &new_commit])
            .status()
            .is_ok_and(|status| status.success())
    );
    assert!(git(&root.join("child"), &["checkout", "-q", &new_commit]));
}
