use std::cell::RefCell;

use crate::{gh::FakeGh, link::PullLink};

use super::{Git, Output};

mod guards;
mod state;

struct Script {
    replies: RefCell<Vec<(String, Output)>>,
    calls: RefCell<Vec<String>>,
}

impl Script {
    fn new(range: &str, rebase: bool) -> Self {
        Self {
            replies: RefCell::new(vec![
                ("status --porcelain".into(), ok("")),
                ("branch --show-current".into(), ok("feat/child")),
                ("rev-parse HEAD".into(), ok("oldhead")),
                ("remote get-url origin".into(), ok("git@github.com:o/r")),
                ("rev-list --merges".into(), ok("")),
                ("fetch origin main".into(), ok("")),
                ("rebase --no-update-refs --onto".into(), outcome(rebase)),
                ("rev-parse HEAD".into(), ok("newhead")),
                ("range-diff".into(), ok(range)),
                ("status --porcelain".into(), ok("")),
                ("push".into(), ok("")),
            ]),
            calls: RefCell::new(Vec::new()),
        }
    }
}

fn outcome(success: bool) -> Output {
    Output {
        success,
        text: String::new(),
    }
}

fn ok(text: &str) -> Output {
    Output {
        success: true,
        text: text.into(),
    }
}

impl Git for Script {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let call = args.join(" ");
        self.calls.borrow_mut().push(call.clone());
        if call == "reset --hard oldhead" || call == "rebase --abort" {
            return Ok(ok(""));
        }
        let mut replies = self.replies.borrow_mut();
        let at = replies
            .iter()
            .position(|(pattern, _)| call.starts_with(pattern))
            .ok_or(call)?;
        Ok(replies.remove(at).1)
    }
}

fn gh() -> FakeGh {
    FakeGh::new().ok(
        "pulls/5",
        include_str!("../../../fixtures/pull-restack-open.json"),
    )
}

fn link() -> PullLink {
    PullLink {
        owner: "o".into(),
        repo: "r".into(),
        number: 5,
    }
}

#[test]
fn equal_pairs_push_with_lease() {
    let git = Script::new("1: a = 1: b same", true);
    assert_eq!(
        super::run(&gh(), &link(), Some("parent"), &git).expect("restack"),
        0
    );
    let calls = git.calls.borrow();
    let fetch = calls
        .iter()
        .position(|call| call == "fetch origin main")
        .expect("fetch");
    let rebase = calls
        .iter()
        .position(|call| call.starts_with("rebase --no-update-refs --onto"))
        .expect("rebase");
    assert!(fetch < rebase);
    assert!(calls.iter().any(|call| call == "push --force-with-lease=refs/heads/feat/child:oldhead origin HEAD:refs/heads/feat/child"));
}

#[test]
fn differing_pair_restores_without_push() {
    let git = Script::new("1: a ! 1: b changed", true);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| call == "reset --hard oldhead"));
    assert!(!calls.iter().any(|call| call.starts_with("push ")));
}

#[test]
fn conflict_aborts_and_does_not_push() {
    let git = Script::new("", false);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    let calls = git.calls.borrow();
    assert!(calls.iter().any(|call| call == "rebase --abort"));
    assert!(!calls.iter().any(|call| call == "reset --hard oldhead"));
    assert!(!calls.iter().any(|call| call.starts_with("push ")));
}

#[test]
fn dirty_tree_refuses_before_git_mutation() {
    let git = Script {
        replies: RefCell::new(vec![("status --porcelain".into(), ok(" M file"))]),
        calls: RefCell::new(Vec::new()),
    };
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert_eq!(git.calls.borrow().as_slice(), ["status --porcelain"]);
}

#[test]
fn missing_onto_from_refuses_before_git_mutation() {
    let git = Script {
        replies: RefCell::new(Vec::new()),
        calls: RefCell::new(Vec::new()),
    };
    assert!(super::run(&gh(), &link(), None, &git).is_err());
    assert!(git.calls.borrow().is_empty());
}

#[test]
fn subject_containing_pair_marker_does_not_accept_changed_pair() {
    let git = Script::new("1: a ! 1: b subject = has equals", true);
    assert!(super::run(&gh(), &link(), Some("parent"), &git).is_err());
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| call.starts_with("push "))
    );
}
