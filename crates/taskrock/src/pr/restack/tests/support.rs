use std::cell::RefCell;

use crate::{gh::FakeGh, link::PullLink};

use super::super::{Git, Output};

pub(super) struct Script {
    pub(super) replies: RefCell<Vec<(String, Output)>>,
    pub(super) calls: RefCell<Vec<String>>,
}

impl Script {
    pub(super) fn new(range: &str, rebase: bool) -> Self {
        Self {
            replies: RefCell::new(vec![
                ("status --porcelain".into(), ok("")),
                ("branch --show-current".into(), ok("feat/child")),
                ("rev-parse HEAD".into(), ok("oldhead")),
                ("remote get-url origin".into(), ok("https://github.com/o/r")),
                (
                    "remote get-url --push --all origin".into(),
                    ok("https://github.com/o/r"),
                ),
                ("rev-list --merges".into(), ok("")),
                ("fetch origin main".into(), ok("")),
                ("ls-files -z --others".into(), ok("")),
                ("diff -z --name-only oldhead origin/main".into(), ok("")),
                ("log -z --name-only".into(), ok("")),
                ("rebase --no-update-refs --onto".into(), outcome(rebase)),
                ("rebase --abort".into(), ok("")),
                ("rev-parse HEAD".into(), ok("newhead")),
                ("range-diff".into(), ok(range)),
                (
                    "rev-list --reverse parent..oldhead".into(),
                    ok("oldcommit\n"),
                ),
                (
                    "rev-list --reverse origin/main..newhead".into(),
                    ok("newcommit\n"),
                ),
                (
                    "diff-tree --no-commit-id -p".into(),
                    ok("diff --git a/a b/a\nindex 1..2\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\n"),
                ),
                (
                    "diff-tree --no-commit-id -p".into(),
                    ok("diff --git a/a b/a\nindex 1..2\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\n"),
                ),
                ("status --porcelain".into(), ok("")),
                ("ls-files -z --others".into(), ok("target/\0")),
                (
                    "diff -z --name-only HEAD oldhead".into(),
                    ok("src/lib.rs\0"),
                ),
                ("log -z --name-only".into(), ok("")),
                ("reset --hard oldhead".into(), ok("")),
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
pub(super) fn ok(text: &str) -> Output {
    Output {
        success: true,
        text: text.into(),
    }
}
pub(super) fn gh() -> FakeGh {
    FakeGh::new().ok(
        "pulls/5",
        include_str!("../../../../fixtures/pull-restack-open.json"),
    )
}
pub(super) fn link() -> PullLink {
    PullLink {
        owner: "o".into(),
        repo: "r".into(),
        number: 5,
    }
}

impl Git for Script {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let call = args.join(" ");
        self.calls.borrow_mut().push(call.clone());
        let mut replies = self.replies.borrow_mut();
        let at = replies
            .iter()
            .position(|(pattern, _)| call.starts_with(pattern))
            .ok_or(call)?;
        Ok(replies.remove(at).1)
    }
}
