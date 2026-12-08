use super::super::Output;
use super::super::symlink_ranges::refuse_raw_symlink_ancestors;
use super::support::{Script, ok};

const ZERO: &[u8] = b"0000000000000000000000000000000000000000";
const ONE: &[u8] = b"1111111111111111111111111111111111111111";

#[test]
fn symlink_replacing_ancestor_directory_is_refused() {
    let raw = record(b"100644", b"120000", b"src", ZERO, ONE);
    let error = refuse_raw_symlink_ancestors(&raw, &[b"src/lib.rs"]).expect_err("ancestor symlink");
    assert!(error.to_string().contains("src"), "{error}");
}

#[test]
fn unrelated_symlink_change_is_allowed() {
    let raw = record(b"100644", b"120000", b"other", ZERO, ONE);
    refuse_raw_symlink_ancestors(&raw, &[b"src/lib.rs"]).expect("unrelated path");
}

#[test]
fn regular_file_change_is_allowed() {
    let raw = record(b"100644", b"100644", b"src", ZERO, ONE);
    refuse_raw_symlink_ancestors(&raw, &[b"src/lib.rs"]).expect("regular file");
}

#[test]
fn malformed_record_is_refused() {
    let error = refuse_raw_symlink_ancestors(b":120000 malformed\0src\0", &[b"src/lib.rs"])
        .expect_err("malformed record");
    assert!(error.to_string().contains("malformed"), "{error}");
}

#[test]
fn replayed_path_becoming_a_default_range_symlink_ancestor_is_refused() {
    let git = scripted(record(b"100644", b"120000", b"src", ZERO, ONE));
    let error = super::super::symlink_ranges::refuse_symlink_ancestors(
        &git, "parent", "replayed", "default",
    )
    .expect_err("default range symlink ancestor");
    assert!(error.to_string().contains("src"), "{error}");
    assert_diff_tree_calls(&git);
}

#[test]
fn unrelated_symlink_in_default_range_is_allowed() {
    let git = scripted(record(b"100644", b"120000", b"other", ZERO, ONE));
    super::super::symlink_ranges::refuse_symlink_ancestors(&git, "parent", "replayed", "default")
        .expect("unrelated symlink");
    assert_diff_tree_calls(&git);
}

fn scripted(default_raw: Vec<u8>) -> Script {
    Script {
        replies: std::cell::RefCell::new(vec![
            (
                "log -z --name-only --format= --no-renames parent..replayed".into(),
                ok("src/lib.rs\0"),
            ),
            ("rev-list parent..replayed".into(), ok("replay-commit\n")),
            ("rev-list parent..default".into(), ok("default-commit\n")),
            (
                "diff-tree --no-commit-id -r -m --no-renames --raw -z replay-commit".into(),
                ok(""),
            ),
            (
                "diff-tree --no-commit-id -r -m --no-renames --raw -z default-commit".into(),
                Output {
                    success: true,
                    text: String::from_utf8(default_raw).expect("raw diff is UTF-8"),
                },
            ),
        ]),
        calls: std::cell::RefCell::new(Vec::new()),
        invocations: std::cell::RefCell::new(Vec::new()),
    }
}

fn assert_diff_tree_calls(git: &Script) {
    let calls = git.calls.borrow();
    let diff_tree: Vec<_> = calls
        .iter()
        .filter(|call| call.starts_with("diff-tree "))
        .map(String::as_str)
        .collect();
    assert_eq!(
        diff_tree,
        [
            "diff-tree --no-commit-id -r -m --no-renames --raw -z replay-commit",
            "diff-tree --no-commit-id -r -m --no-renames --raw -z default-commit",
        ]
    );
}

fn record(old_mode: &[u8], new_mode: &[u8], path: &[u8], old: &[u8], new: &[u8]) -> Vec<u8> {
    let mut raw = Vec::new();
    raw.extend_from_slice(b":");
    raw.extend_from_slice(old_mode);
    raw.push(b' ');
    raw.extend_from_slice(new_mode);
    raw.push(b' ');
    raw.extend_from_slice(old);
    raw.push(b' ');
    raw.extend_from_slice(new);
    raw.extend_from_slice(b" M\0");
    raw.extend_from_slice(path);
    raw.push(0);
    raw
}
