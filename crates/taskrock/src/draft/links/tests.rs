//! Tests of the links in a draft.

use super::{is_link, parse, used};
use crate::draft::Draft;
use crate::draft::parse::{parse_issue, parse_plan};

const PLAN: &str = "id = \"p\"\nrepo = \"tailrocks/taskrock\"\nproject = \"https://github.com/orgs/tailrocks/projects/3\"\n";

fn issue(key: &str, parent: &str, blocked_by: &[&str]) -> crate::draft::DraftIssue {
    let blocked_by = blocked_by
        .iter()
        .map(|link| format!("\"{link}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let text = format!(
        "+++\nkey = \"{key}\"\ntitle = \"{key}\"\ntype = \"Task\"\nparent = \"{parent}\"\nblocked_by = [{blocked_by}]\n+++\n"
    );
    parse_issue(&format!("{key}.md"), &text, "tailrocks/taskrock").expect("the test issue parses")
}

#[test]
fn used_returns_each_parent_and_blocker_link_once() {
    let first = "https://github.com/tailrocks/taskrock/issues/10";
    let second = "https://github.com/tailrocks/taskrock/issues/20";
    let third = "https://github.com/tailrocks/taskrock/issues/30";
    let plan = parse_plan(PLAN).expect("the test plan parses");
    let draft = Draft {
        plan,
        issues: vec![
            issue("A", third, &[first, third]),
            issue("B", second, &[first, second]),
        ],
    };

    let found = used(&draft);
    let urls: Vec<_> = found.iter().map(crate::link::IssueLink::url).collect();
    assert_eq!(urls, [third, first, second]);
}

#[test]
fn full_issue_link_parses() {
    let link = parse("https://github.com/tailrocks/taskrock/issues/50").expect("a link");
    assert_eq!(
        (link.owner.as_str(), link.repo.as_str(), link.number),
        ("tailrocks", "taskrock", 50)
    );
}

#[test]
fn only_the_full_shape_is_a_link() {
    for bad in [
        "https://github.com/tailrocks/taskrock/pull/50",
        "https://github.com/tailrocks/taskrock/issues/50/",
        "https://github.com/tailrocks/taskrock/issues/50#x",
        "https://example.com/tailrocks/taskrock/issues/50",
        "https://api.github.com/repos/tailrocks/taskrock/issues/50",
        "tailrocks/taskrock#50",
        "E1",
    ] {
        assert!(parse(bad).is_none(), "{bad}");
    }
}

#[test]
fn a_value_that_starts_with_https_is_meant_as_a_link() {
    assert!(is_link("https://example.com"));
    assert!(!is_link("E1"));
}
