//! Tests of branch issue-number parsing.

use crate::stack::issue_number;

#[test]
fn issue_branch_number_is_parsed() {
    assert_eq!(issue_number("feat/issue-123"), Some(123));
}

#[test]
fn other_branch_name_has_no_issue_number() {
    assert_eq!(issue_number("main"), None);
}

#[test]
fn malformed_issue_number_has_no_issue_number() {
    assert_eq!(issue_number("feat/issue-not-a-number"), None);
}
