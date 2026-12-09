use std::cell::RefCell;

use crate::{gh::FakeGh, link::PullLink};

use super::super::{Git, Output};

pub(super) struct Script {
    pub(super) replies: RefCell<Vec<(String, Output)>>,
    pub(super) calls: RefCell<Vec<String>>,
    pub(super) invocations: RefCell<Vec<String>>,
}

pub(super) fn is_command(call: &str, command: &str) -> bool {
    let mut args = call.split_whitespace().peekable();
    while args.peek() == Some(&"-c") {
        let mut pair = args.clone();
        pair.next();
        let Some(config) = pair.next() else {
            break;
        };
        if config.split_once('=').is_none_or(|(key, _)| key.is_empty()) {
            break;
        }
        args.next();
        args.next();
    }
    args.next() == Some(command)
}

#[cfg(windows)]
pub(super) fn root() -> &'static str {
    "C:\\repo"
}

#[cfg(not(windows))]
pub(super) fn root() -> &'static str {
    "/repo"
}

impl Script {
    pub(super) fn new(range: &str, rebase: bool) -> Self {
        let root = format!("{}\n", root());
        Self {
            replies: RefCell::new(vec![
                ("status --porcelain".into(), ok("")),
                ("branch --show-current".into(), ok("feat/child")),
                ("rev-parse HEAD".into(), ok("oldhead")),
                ("rev-parse --show-toplevel".into(), ok(&root)),
                ("ls-files -v -z".into(), ok("")),
                (
                    "log -z --name-only --format= --no-renames parent..oldhead".into(),
                    ok(""),
                ),
                ("rev-parse --show-toplevel".into(), ok(&root)),
                ("remote get-url origin".into(), ok("https://github.com/o/r")),
                (
                    "remote get-url --push --all origin".into(),
                    ok("https://github.com/o/r"),
                ),
                ("rev-parse --absolute-git-dir".into(), ok("/repo/.git\n")),
                ("rev-parse --absolute-git-dir".into(), ok("/repo/.git\n")),
                (
                    "config --local --show-origin --null --list".into(),
                    ok(""),
                ),
                ("rev-list --merges".into(), ok("")),
                (
                    "-c core.hooksPath=/dev/null fetch origin +refs/heads/main:refs/remotes/origin/main".into(),
                    ok(""),
                ),
                ("ls-files -z --others".into(), ok("")),
                ("ls-files -z".into(), ok("src/lib.rs\0")),
                ("ls-files -z".into(), ok("src/lib.rs\0")),
                (
                    "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main"
                        .into(),
                    ok(""),
                ),
                ("log --ignore-submodules=none -z --name-only".into(), ok("")),
                ("ls-tree -r -z".into(), ok("")),
                ("ls-tree -r -z".into(), ok("")),
                (
                    "-c core.hooksPath=/dev/null -c submodule.recurse=false -c merge.directoryRenames=false rebase --no-update-refs --onto".into(),
                    outcome(rebase),
                ),
                ("-c core.hooksPath=/dev/null -c submodule.recurse=false rebase --abort".into(), ok("")),
                ("rev-parse HEAD".into(), ok("newhead")),
                ("range-diff".into(), ok(range)),
                (
                    "rev-list --reverse parent..oldhead".into(),
                    ok("oldcommit\n"),
                ),
                (
                    "rev-list --reverse refs/remotes/origin/main..newhead".into(),
                    ok("newcommit\n"),
                ),
                (
                    "-c core.quotePath=true diff-tree --no-commit-id -r".into(),
                    ok(":100644 100644 aaa bbb M\ta\n"),
                ),
                (
                    "-c core.quotePath=true diff-tree --no-commit-id -r".into(),
                    ok(":100644 100644 aaa bbb M\ta\n"),
                ),
                ("status --porcelain".into(), ok("")),
                ("ls-files -z --others".into(), ok("target/\0")),
                (
                    "diff --ignore-submodules=none -z --name-only HEAD oldhead".into(),
                    ok("src/lib.rs\0"),
                ),
                (
                    "-c core.hooksPath=/dev/null reset --hard --no-recurse-submodules oldhead".into(),
                    ok(""),
                ),
                ("-c core.hooksPath=/dev/null push".into(), ok("")),
            ]),
            calls: RefCell::new(Vec::new()),
            invocations: RefCell::new(Vec::new()),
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
        self.invocations.borrow_mut().push(args.join(" "));
        let normalized = if args.starts_with(&[
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
        ]) {
            &args[4..]
        } else {
            args
        };
        let normalized = if normalized.first() == Some(&"-C") {
            normalized.get(2..).unwrap_or_default()
        } else {
            normalized
        };
        let call = legacy_call(normalized);
        self.calls.borrow_mut().push(call.clone());
        if call.starts_with("config --bool --get core.") {
            return Ok(outcome(false));
        }
        let mut replies = self.replies.borrow_mut();
        if call.starts_with("rev-list parent..oldhead")
            || call.starts_with("rev-list parent..refs/remotes/origin/main")
        {
            return Ok(ok(""));
        }
        let longest = replies
            .iter()
            .filter(|(pattern, _)| call.starts_with(pattern))
            .map(|(pattern, _)| pattern.len())
            .max()
            .ok_or_else(|| call.clone())?;
        let at = replies
            .iter()
            .position(|(pattern, _)| pattern.len() == longest && call.starts_with(pattern))
            .ok_or_else(|| call.clone())?;
        Ok(replies.remove(at).1)
    }
}

fn legacy_call(args: &[&str]) -> String {
    let call = args.join(" ");
    if [
        "fetch ",
        "push ",
        "reset ",
        "rebase ",
        "-c submodule.recurse=false",
        "-c merge.directoryRenames=false",
    ]
    .iter()
    .any(|prefix| call.starts_with(prefix))
    {
        format!("-c core.hooksPath=/dev/null {call}")
    } else {
        call
    }
}

#[cfg(test)]
mod tests {
    use super::is_command;

    #[test]
    fn recognizes_commands_after_only_valid_config_pairs() {
        assert!(is_command("-c submodule.recurse=false rebase", "rebase"));
        assert!(is_command("rebase", "rebase"));
        assert!(!is_command("-c rebase", "rebase"));
        assert!(is_command("-c a=b -c c=d reset", "reset"));
    }
}
