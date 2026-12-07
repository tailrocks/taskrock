//! Tests of `Scratch`.

use std::io::ErrorKind;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;

use super::Scratch;

#[test]
fn folder_exists_while_held_and_is_gone_after_drop() {
    let guard = Scratch::new("held").expect("the folder is made");
    let path = guard.path().to_path_buf();
    assert!(path.is_dir());
    drop(guard);
    assert!(!path.exists());
}

#[test]
fn drop_removes_the_content_of_the_folder() {
    let guard = Scratch::new("content").expect("the folder is made");
    let folder = guard.path().to_path_buf();
    let file = guard.write("a.md", "x").expect("the file is written");
    assert_eq!(file, folder.join("a.md"));
    assert_eq!(std::fs::read_to_string(&file).expect("reads back"), "x");
    drop(guard);
    assert!(!file.exists());
    assert!(!folder.exists());
}

#[test]
fn write_replaces_existing_content_and_leaves_no_temporary_file() {
    let guard = Scratch::new("replace").expect("the folder is made");
    let first = guard.write("a.md", "first").expect("the file is written");
    let second = guard.write("a.md", "second").expect("the file is replaced");

    assert_eq!(second, guard.path().join("a.md"));
    assert!(second.starts_with(guard.path()));
    assert_eq!(
        std::fs::read_to_string(first).expect("reads back"),
        "second"
    );
    let entries = std::fs::read_dir(guard.path())
        .expect("folder can be read")
        .count();
    assert_eq!(entries, 1);
}

// Unix only: creating a symlink on Windows needs a privilege that test runners lack. The
// rename-onto-the-name contract it checks is the same on every platform, and
// `write_replaces_existing_content_and_leaves_no_temporary_file` runs everywhere.
#[cfg(unix)]
#[test]
fn write_replaces_symlink_without_changing_its_target() {
    use std::os::unix::fs::symlink;

    let guard = Scratch::new("symlink").expect("the folder is made");
    let target = Scratch::new("symlink-target").expect("the target folder is made");
    let target_file = target
        .write("target.md", "original")
        .expect("target is written");
    let link = guard.path().join("link.md");
    symlink(&target_file, &link).expect("the symlink is made");

    let returned = guard
        .write("link.md", "replacement")
        .expect("link is replaced");

    assert_eq!(returned, link);
    assert!(
        std::fs::symlink_metadata(&returned)
            .expect("metadata is available")
            .file_type()
            .is_file()
    );
    assert_eq!(
        std::fs::read_to_string(returned).expect("reads replacement"),
        "replacement"
    );
    assert_eq!(
        std::fs::read_to_string(target_file).expect("reads target"),
        "original"
    );
}

#[test]
fn folder_is_removed_when_the_test_panics() {
    let mut seen: Option<(PathBuf, bool)> = None;
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let guard = Scratch::new("panic").expect("the folder is made");
        seen = Some((guard.path().to_path_buf(), guard.path().is_dir()));
        panic!("the test fails");
    }));
    assert!(outcome.is_err());
    let (path, was_dir) = seen.expect("the path was stored");
    assert!(was_dir);
    assert!(!path.exists());
}

#[test]
fn two_folders_with_one_prefix_are_separate() {
    let first = Scratch::new("same").expect("the first folder is made");
    let second = Scratch::new("same").expect("the second folder is made");
    assert_ne!(first.path(), second.path());
    assert!(first.path().is_dir());
    assert!(second.path().is_dir());
    let first_path = first.path().to_path_buf();
    drop(first);
    assert!(second.path().is_dir());
    assert!(!first_path.exists());
}

#[test]
fn new_skips_a_folder_that_already_exists() {
    let parent = Scratch::new("parent").expect("the parent is made");
    let tmp = parent.path().parent().expect("the temporary directory");
    let stale: Vec<PathBuf> = (0..50)
        .map(|k| tmp.join(format!("taskrock-stale-{}-{k}", std::process::id())))
        .collect();
    for path in &stale {
        std::fs::create_dir(path).expect("the stale folder is made");
    }
    let made = Scratch::new("stale");
    for path in &stale {
        std::fs::remove_dir(path).expect("the stale folder is removed");
    }
    let made = made.expect("a free name is found");
    assert!(!stale.iter().any(|path| path == made.path()));
    assert!(made.path().is_dir());
}

#[test]
fn new_returns_an_error_that_is_not_a_name_clash() {
    let error = Scratch::new("no/such/dir").expect_err("the parent folder is missing");
    assert_eq!(error.kind(), ErrorKind::NotFound);
}

#[test]
fn dropping_after_the_folder_was_removed_does_not_panic() {
    let guard = Scratch::new("gone").expect("the folder is made");
    std::fs::remove_dir(guard.path()).expect("the folder is removed by hand");
    drop(guard);
}

#[test]
fn write_rejects_a_name_that_escapes_the_folder() {
    let guard = Scratch::new("escape").expect("the folder is made");
    let folder_name = guard
        .path()
        .file_name()
        .expect("the scratch folder has a name")
        .to_string_lossy();
    let outside_name = format!("{folder_name}-outside");
    let outside = guard
        .path()
        .parent()
        .expect("the scratch folder has a parent")
        .join(&outside_name);

    let error = guard
        .write(&format!("../{outside_name}"), "overwritten")
        .expect_err("the file name cannot leave the scratch folder");

    assert_eq!(error.kind(), ErrorKind::InvalidInput);
    assert!(!outside.exists());
}
