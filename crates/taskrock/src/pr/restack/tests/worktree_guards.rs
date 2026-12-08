use std::fs;

use crate::scratch::Scratch;

use super::super::{Git, Output};
use super::real_git::{Repo, git, init, isolated, rev};

struct IgnoredListing<'a>(&'a Repo);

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
                text: ".env\0".to_owned(),
            });
        }
        self.0.run(args)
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
    let error = super::super::refuse_ignored_collisions(&IgnoredListing(&repo), &path, &changed)
        .expect_err("configured case-insensitive path collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
}

#[test]
fn changed_gitlink_with_dirty_ignored_submodule_is_refused() {
    let folder = Scratch::new("restack-dirty-submodule").expect("scratch folder");
    let source = folder.path().join("source");
    fs::create_dir(&source).expect("submodule source");
    init(&source);
    fs::write(source.join("file"), "base").expect("submodule file");
    assert!(git(&source, &["add", "file"]));
    assert!(git(&source, &["commit", "-qm", "submodule base"]));
    let path = folder.path().join("super");
    fs::create_dir(&path).expect("superproject");
    init(&path);
    assert!(
        isolated()
            .arg("-C")
            .arg(&path)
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
    fs::write(
        path.join(".gitmodules"),
        "[submodule \"child\"]\n path = child\n url = ./source\n ignore = all\n",
    )
    .expect("gitmodules");
    assert!(git(&path, &["add", ".gitmodules", "child"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let repo = Repo(path.clone());
    let base = rev(&repo, "HEAD");
    fs::write(source.join("file"), "changed").expect("submodule update");
    assert!(git(&source, &["commit", "-qam", "submodule update"]));
    assert!(
        isolated()
            .args(["-c", "protocol.file.allow=always", "-C"])
            .arg(path.join("child"))
            .args(["fetch", "../../source"])
            .status()
            .is_ok_and(|status| status.success())
    );
    assert!(git(&path.join("child"), &["checkout", "-q", "FETCH_HEAD"]));
    assert!(git(&path, &["checkout", "-qb", "target"]));
    assert!(git(&path, &["add", "-f", "child"]));
    assert!(git(&path, &["commit", "-qm", "gitlink update"]));
    assert!(git(&path, &["checkout", "-q", "--detach", &base]));
    fs::write(path.join("child/local"), "dirty").expect("dirty submodule file");
    let changed = super::super::changed_paths(&repo, &base, "target", "target").expect("paths");
    let before = rev(&repo, "HEAD");
    let error = super::super::refuse_changed_submodule_edits(&repo, &base, "target", &changed)
        .expect_err("dirty changed submodule");
    assert!(error.to_string().contains("child"), "{error}");
    assert_eq!(rev(&repo, "HEAD"), before);
}
