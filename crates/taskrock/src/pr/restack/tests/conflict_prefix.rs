use std::{fs, path::Path};

use super::super::{Git, Output};
use super::real_git::{Repo, git, init};
use crate::scratch::Scratch;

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

fn conflict_is_refused(
    config: Option<&str>,
    ignored: &[u8],
    changed: &[u8],
    directory: &str,
) -> bool {
    let folder = Scratch::new("restack-conflict-prefix").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    if let Some(setting) = config {
        assert!(git(&path, &["config", setting, "true"]));
    } else {
        assert!(git(&path, &["config", "core.ignorecase", "false"]));
        assert!(git(&path, &["config", "core.precomposeunicode", "false"]));
    }
    tracked_conflict_path(&path, directory);
    let listing = IgnoredListing {
        repo: &repo,
        entries: ignored,
    };
    super::super::refuse_ignored_collisions(&listing, &path, changed).is_err()
}

fn tracked_conflict_path(path: &Path, directory: &str) {
    fs::create_dir_all(path.join(directory)).expect("tracked directory");
    fs::write(path.join(directory).join("child"), "tracked").expect("tracked child");
    fs::write(path.join(format!("{directory}~")), "tracked conflict point")
        .expect("tracked conflict point");
    let tracked = format!("{directory}/child");
    let conflict_point = format!("{directory}~");
    assert!(git(path, &["add", &tracked, &conflict_point]));
    assert!(git(path, &["commit", "-qm", "base"]));
}

#[test]
fn ignorecase_refuses_case_different_conflict_side_name() {
    assert!(conflict_is_refused(
        Some("core.ignorecase"),
        b"DIR~1234567 (subject)/\0",
        b"dir~\0",
        "dir"
    ));
}

#[test]
fn precompose_refuses_nfd_conflict_side_name() {
    let prefix = "caf\u{e9}~".as_bytes();
    let ignored_prefix = "cafe\u{301}~".as_bytes();
    let ignored = "cafe\u{301}~HEAD/\0".as_bytes();
    assert_ne!(prefix, ignored_prefix);
    assert!(ignored.starts_with(ignored_prefix));
    assert!(conflict_is_refused(
        Some("core.precomposeunicode"),
        ignored,
        "caf\u{e9}~\0".as_bytes(),
        "caf\u{e9}"
    ));
}

#[test]
fn default_config_keeps_case_different_conflict_name_distinct() {
    assert!(!conflict_is_refused(
        None,
        b"DIR~1234567 (subject)/\0",
        b"dir~\0",
        "dir"
    ));
}
