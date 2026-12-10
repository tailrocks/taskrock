//! Tests of `Scratch::write`.

use std::io::ErrorKind;

use super::Scratch;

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

fn refused(name: &str) {
    let guard = Scratch::new("refused").expect("the folder is made");
    let error = guard.write(name, "x").expect_err(name);
    assert_eq!(error.kind(), ErrorKind::InvalidInput, "{name:?}");
    let entries = std::fs::read_dir(guard.path())
        .expect("folder can be read")
        .count();
    assert_eq!(entries, 0, "{name:?}");
}

#[test]
fn write_rejects_a_name_with_a_separator() {
    for name in ["a/b", "a/", "a/.", "./a"] {
        refused(name);
    }
}

#[test]
fn write_rejects_an_absolute_path() {
    let outside = Scratch::new("absolute").expect("the folder is made");
    let file = outside.path().join("a.md");
    refused(file.to_str().expect("a UTF-8 path"));
    assert!(!file.exists());
}

#[test]
fn write_rejects_a_name_that_is_not_a_normal_component() {
    for name in ["", ".", ".."] {
        refused(name);
    }
}
