//! Tests of bounded blocker chains.

use crate::error::Error;
use crate::gh::FakeGh;
use crate::github::items::Item;

use super::{blockers, item, link, pull};
use crate::stack::base;

fn chain_gh(hops: u64) -> FakeGh {
    let mut gh = FakeGh::new()
        .ok("blocked_by", &blockers(&[("r", 100)]))
        .ok("head=o:feat/issue-100&", &pull(100, "feat/issue-1"));
    for number in 1..=hops {
        let base = if number == hops {
            if hops == 21 {
                "feat/issue-21".to_owned()
            } else {
                "main".to_owned()
            }
        } else {
            format!("feat/issue-{}", number + 1)
        };
        gh = gh.ok(
            &format!("head=o:feat/issue-{number}&"),
            &pull(number, &base),
        );
    }
    gh
}

fn cyclic_chain_gh() -> FakeGh {
    let mut gh = FakeGh::new()
        .ok("blocked_by", &blockers(&[("r", 100)]))
        .ok("head=o:feat/issue-100&", &pull(100, "feat/issue-1"));
    for number in 1..=20 {
        let base = if number == 20 {
            "feat/issue-1".to_owned()
        } else {
            format!("feat/issue-{}", number + 1)
        };
        gh = gh.ok(
            &format!("head=o:feat/issue-{number}&"),
            &pull(number, &base),
        );
    }
    gh
}

fn stack_item() -> Item {
    item(7, "Todo")
}

#[test]
fn exactly_twenty_hops_still_find_the_top() {
    let gh = chain_gh(20);
    let stack = base(&gh, &[item(100, "In Progress")], &stack_item()).expect("a stack");

    assert_eq!(stack.blocker, link(100));
    assert_eq!(stack.base, "feat/issue-100");
    assert!(!gh.calls().iter().any(|(call, _)| call.contains("issue-21")));
}

#[test]
fn cycle_at_twenty_hops_uses_existing_cycle_handling() {
    let gh = cyclic_chain_gh();
    let stack = base(&gh, &[item(100, "In Progress")], &stack_item())
        .expect("a cycle is handled as an already seen issue");

    assert_eq!(stack.blocker, link(100));
    assert_eq!(stack.base, "feat/issue-100");
    assert!(!gh.calls().iter().any(|(call, _)| call.contains("issue-21")));
}

#[test]
fn twenty_one_hops_are_refused_without_requesting_past_the_limit() {
    let gh = chain_gh(21);
    let error = base(&gh, &[item(100, "In Progress")], &stack_item())
        .expect_err("an incomplete chain cannot be judged");

    assert!(matches!(
        error,
        Error::Refused(message)
            if message == "cannot stack: the stack chain is longer than 20 bases and cannot be judged"
    ));
    assert!(!gh.calls().iter().any(|(call, _)| call.contains("issue-21")));
}
