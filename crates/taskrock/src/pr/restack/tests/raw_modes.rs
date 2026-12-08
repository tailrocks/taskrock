use super::super::submodule_ranges::raw_modes_are_not_gitlinks;

#[test]
fn replacing_gitlink_with_file_is_non_gitlink() {
    assert!(raw_modes_are_not_gitlinks(
        b":160000 100644 0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 M"
    ));
}

#[test]
fn replacing_file_with_gitlink_is_non_gitlink() {
    assert!(raw_modes_are_not_gitlinks(
        b":100644 160000 0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 M"
    ));
}

#[test]
fn gitlink_to_gitlink_is_gitlink_only() {
    assert!(!raw_modes_are_not_gitlinks(
        b":160000 160000 0000000000000000000000000000000000000000 1111111111111111111111111111111111111111 M"
    ));
}

#[test]
fn deleted_gitlink_is_refused() {
    assert!(raw_modes_are_not_gitlinks(
        b":160000 000000 0000000000000000000000000000000000000000 0000000000000000000000000000000000000000 D"
    ));
}

#[test]
fn malformed_header_is_refused() {
    assert!(raw_modes_are_not_gitlinks(b":160000 160000 abcdef0"));
}
