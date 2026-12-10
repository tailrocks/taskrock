use std::cell::RefCell;

use crate::{gh::FakeGh, link::PullLink};

use super::super::{Git, Output, Place, Query};

/// The `--onto-from` of every scripted run: a full lowercase object id.
pub(super) const PARENT: &str = "1111111111111111111111111111111111111111";

/// A scripted Git. Each call is recorded as `<place>: <args>` (`operator`, `private`,
/// `network`), without `--end-of-options`, and answered by the reply with the longest matching prefix, which is then used up.
pub(super) struct Script {
    pub(super) replies: RefCell<Vec<(String, Output)>>,
    pub(super) calls: RefCell<Vec<String>>,
}

/// Whether `call` runs the Git command `command`, after its place and any `-c` pairs.
pub(super) fn is_command(call: &str, command: &str) -> bool {
    let mut args = call.split_whitespace().skip(1).peekable();
    while args.peek() == Some(&"-c") {
        args.next();
        args.next();
    }
    args.next() == Some(command)
}

impl Script {
    /// A run that pushes when `range` holds only equal pairs and `rebase` succeeds.
    pub(super) fn new(range: &str, rebase: bool) -> Self {
        Self::with(vec![
            ("operator: version", ok("git version 2.54.0\n")),
            ("network: fetch", ok("")),
            (
                "private: rev-parse --verify --quiet refs/remotes/origin/feat/child^{commit}",
                ok("2222222222222222222222222222222222222222\n"),
            ),
            (
                "private: cat-file -t 1111111111111111111111111111111111111111",
                ok("commit\n"),
            ),
            (
                "private: merge-base --is-ancestor 1111111111111111111111111111111111111111 2222222222222222222222222222222222222222",
                outcome(true),
            ),
            ("private: merge-base --is-ancestor", outcome(false)),
            ("network: fetch", ok("")),
            (
                "private: merge-base --is-ancestor 1111111111111111111111111111111111111111 refs/pull/4/head",
                outcome(true),
            ),
            (
                "private: rev-list 1111111111111111111111111111111111111111..2222222222222222222222222222222222222222",
                ok("oldcommit\n"),
            ),
            (
                "private: rev-list 2222222222222222222222222222222222222222 ^1111111111111111111111111111111111111111",
                ok("oldcommit\n"),
            ),
            ("private: rev-list --merges", ok("")),
            (
                "private: rev-parse --verify refs/remotes/origin/main^{tree}",
                ok("tree\n"),
            ),
            ("private: merge-tree --write-tree", ok("tree\n")),
            (
                "private: checkout -q --detach 2222222222222222222222222222222222222222",
                ok(""),
            ),
            ("private: rebase --no-update-refs --onto", outcome(rebase)),
            ("private: rev-parse HEAD", ok("newhead\n")),
            ("private: range-diff", ok(range)),
            (
                "private: rev-list --reverse 1111111111111111111111111111111111111111..2222222222222222222222222222222222222222",
                ok("oldcommit\n"),
            ),
            (
                "private: rev-list --reverse refs/remotes/origin/main..newhead",
                ok("newcommit\n"),
            ),
            (
                "private: diff-tree --no-commit-id -r",
                ok(":100644 100644 aaa bbb M\ta\n"),
            ),
            (
                "private: diff-tree --no-commit-id -r",
                ok(":100644 100644 aaa bbb M\ta\n"),
            ),
            ("network: push", ok("")),
        ])
    }

    pub(super) fn with(replies: Vec<(&str, Output)>) -> Self {
        Self {
            replies: RefCell::new(
                replies
                    .into_iter()
                    .map(|(p, o)| (p.to_owned(), o))
                    .collect(),
            ),
            calls: RefCell::new(Vec::new()),
        }
    }

    /// Replace the text of the `nth` reply whose pattern starts with `prefix`.
    pub(super) fn set(&self, prefix: &str, nth: usize, text: &str) {
        self.reply(prefix, nth).text = text.into();
    }

    /// Make the `nth` reply whose pattern starts with `prefix` fail.
    pub(super) fn fail(&self, prefix: &str, nth: usize) {
        self.reply(prefix, nth).success = false;
    }

    fn reply(&self, prefix: &str, nth: usize) -> std::cell::RefMut<'_, Output> {
        std::cell::RefMut::map(self.replies.borrow_mut(), |replies| {
            &mut replies
                .iter_mut()
                .filter(|(call, _)| call.starts_with(prefix))
                .nth(nth)
                .expect("scripted reply")
                .1
        })
    }

    pub(super) fn ran(&self, command: &str) -> bool {
        self.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, command))
    }

    fn answer(&self, call: &str) -> Result<Output, String> {
        self.calls.borrow_mut().push(call.to_owned());
        let mut replies = self.replies.borrow_mut();
        let longest = replies
            .iter()
            .filter(|(pattern, _)| call.starts_with(pattern))
            .map(|(pattern, _)| pattern.len())
            .max()
            .ok_or_else(|| call.to_owned())?;
        let at = replies
            .iter()
            .position(|(pattern, _)| pattern.len() == longest && call.starts_with(pattern))
            .ok_or_else(|| call.to_owned())?;
        Ok(replies.remove(at).1)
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
    FakeGh::new()
        .ok(
            "pulls/5",
            include_str!("../../../../fixtures/pull-restack-open.json"),
        )
        .ok("auth token", "gho_fixture\n")
        .ok(
            "commits/1111111111111111111111111111111111111111/pulls",
            r#"[[{"number":4,"merged_at":"2026-01-01T00:00:00Z","base":{"ref":"main","repo":{"full_name":"o/r"}}}]]"#,
        )
        .ok("commits/oldcommit/pulls", "[[]]")
}

pub(super) fn link() -> PullLink {
    PullLink {
        owner: "o".into(),
        repo: "r".into(),
        number: 5,
    }
}

impl Git for Script {
    fn query(&self, query: Query) -> Result<Output, String> {
        self.answer(&format!("operator: {}", query.args().join(" ")))
    }

    fn run(&self, place: Place<'_>, args: &[&str]) -> Result<Output, String> {
        let place = match place {
            Place::Private => "private",
            Place::Network(_) => "network",
        };
        let args: Vec<&str> = args
            .iter()
            .copied()
            .filter(|arg| *arg != "--end-of-options")
            .collect();
        self.answer(&format!("{place}: {}", args.join(" ")))
    }
}
