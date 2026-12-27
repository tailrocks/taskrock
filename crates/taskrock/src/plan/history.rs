mod baseline;
mod blobs;

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::Path;
use std::process::{Command, Output};

use super::files::portable_relative;
use super::model::{Findings, Item, Plan, error};
use super::time::Timestamp;
use baseline::{Baseline, PriorItem};
use serde::Serialize;

const HEAD_FILE: &str = "PLAN.md";

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum History {
    Unavailable,
    Checked,
    Incomplete,
}

pub(super) fn check(root: &Path, plan: &Plan, items: &[Item], out: &mut Findings) -> History {
    match check_revisions(root, plan, items, out) {
        Ok(true) => History::Checked,
        Ok(false) => History::Unavailable,
        Err(problem) => {
            error(out, HEAD_FILE, 1, "history-read", problem);
            History::Incomplete
        }
    }
}

fn check_revisions(
    root: &Path,
    plan: &Plan,
    items: &[Item],
    out: &mut Findings,
) -> io::Result<bool> {
    if !root.is_dir() {
        return Ok(false);
    }
    let output = git(root)
        .args(["rev-parse", "--is-inside-work-tree"])
        .output()?;
    if !output.status.success() {
        if output.stderr.starts_with(b"fatal: not a git repository") {
            return Ok(false);
        }
        return Err(git_error(&output));
    }
    if output.stdout.trim_ascii() != b"true" {
        return Ok(false);
    }
    let mut checked = false;
    for revision in baselines(root)? {
        checked |= compare(root, plan, items, &revision, out)?;
    }
    Ok(checked)
}

fn baselines(root: &Path) -> io::Result<BTreeSet<String>> {
    let mut revisions = BTreeSet::new();
    let Some(head) = revision(root, "HEAD")? else {
        return Ok(revisions);
    };
    let shallow = git(root)
        .args(["rev-parse", "--is-shallow-repository"])
        .output()?;
    if !shallow.status.success() {
        return Err(git_error(&shallow));
    }
    let shallow = shallow.stdout.trim_ascii() == b"true";
    let parent = revision(root, "HEAD^")?;
    if shallow && parent.is_none() {
        return Err(io::Error::other(
            "shallow Git checkout is missing the parent of HEAD; fetch more history",
        ));
    }
    revisions.extend(parent);
    if let Some(main) = revision(root, "refs/remotes/origin/main")? {
        let merge_base = git(root).args(["merge-base", &head, &main]).output()?;
        match merge_base.status.code() {
            Some(0) => {
                revisions.insert(
                    String::from_utf8_lossy(&merge_base.stdout)
                        .trim()
                        .to_owned(),
                );
            }
            Some(1) if shallow => {
                return Err(io::Error::other(
                    "shallow Git checkout is missing the merge base with origin/main; fetch more history",
                ));
            }
            Some(1) => {}
            _ => return Err(git_error(&merge_base)),
        }
    }
    revisions.insert(head);
    Ok(revisions)
}

fn revision(root: &Path, reference: &str) -> io::Result<Option<String>> {
    let output = git(root)
        .args(["rev-parse", "--verify", "--quiet", reference])
        .output()?;
    match output.status.code() {
        Some(0) => Ok(Some(
            String::from_utf8_lossy(&output.stdout).trim().to_owned(),
        )),
        Some(1) => Ok(None),
        _ => Err(git_error(&output)),
    }
}

fn compare(
    root: &Path,
    plan: &Plan,
    items: &[Item],
    revision: &str,
    out: &mut Findings,
) -> io::Result<bool> {
    let entries = blobs::tree(root, revision)?;
    if !entries.iter().any(|(file, _)| file == HEAD_FILE) {
        return Ok(false);
    }
    let texts = blobs::read(root, &entries)?;
    let by_key: BTreeMap<&str, &Item> = items.iter().map(|item| (item.key(), item)).collect();
    let retired: BTreeSet<&str> = plan.head.retired_keys.iter().map(String::as_str).collect();
    for ((file, _), text) in entries.iter().zip(&texts) {
        let Some(before) = text.as_deref().and_then(Baseline::read) else {
            continue;
        };
        if file == HEAD_FILE {
            compare_plan(plan, &before, &retired, out);
        } else if let Some(before) = before.item() {
            if let Some(item) = by_key.get(before.key.as_str()) {
                compare_item(item, &before, out);
            } else if !retired.contains(before.key.as_str()) {
                error(
                    out,
                    HEAD_FILE,
                    1,
                    "history-retired",
                    format_args!("{} disappeared without a retirement", before.key),
                );
            }
        }
    }
    Ok(true)
}

fn compare_plan(plan: &Plan, before: &Baseline, retired: &BTreeSet<&str>, out: &mut Findings) {
    if before
        .field::<String>("id")
        .is_some_and(|id| id != plan.head.id)
    {
        error(
            out,
            HEAD_FILE,
            1,
            "history-id",
            "the plan ID differs from its previous Git tree",
        );
    }
    for key in before
        .field::<Vec<String>>("retired_keys")
        .unwrap_or_default()
    {
        if !retired.contains(key.as_str()) {
            error(
                out,
                HEAD_FILE,
                1,
                "history-retired",
                format_args!("{key} was already retired"),
            );
        }
    }
}

fn compare_item(item: &Item, before: &PriorItem, out: &mut Findings) {
    let after = &item.head;
    if before.kind.is_some_and(|kind| kind != after.kind) {
        item.finding(
            out,
            "history-type",
            "the previous Git tree used this key for a different item type",
        );
    }
    if after.tracks.is_some() {
        return;
    }
    let Some(moves) = &before.moves else {
        return;
    };
    if !after.moves.starts_with(moves) {
        item.finding(
            out,
            "history-move",
            "previous deadline moves must remain unchanged and in order",
        );
        return;
    }
    let Some(deadline) = before.deadline.as_ref().map(super::time::Endpoint::nanos) else {
        return;
    };
    if let Some(next) = after.moves.get(moves.len()) {
        if next.from.nanos() != deadline {
            item.finding(
                out,
                "history-move",
                "new moves must start at the previous deadline",
            );
        }
    } else if after.deadline.as_ref().map(Timestamp::nanos) != deadline {
        item.finding(
            out,
            "history-move",
            "a deadline change needs a move from the previous deadline",
        );
    }
}

fn git(root: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_COMMON_DIR")
        .env("LC_ALL", "C")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ALLOW_PROTOCOL", "");
    command
}

fn git_error(output: &Output) -> io::Error {
    io::Error::other(String::from_utf8_lossy(&output.stderr).trim().to_owned())
}

fn is_item(file: &str) -> bool {
    if !portable_relative(file)
        || !file.starts_with("items/")
        || Path::new(file)
            .extension()
            .is_none_or(|extension| extension != "md")
    {
        return false;
    }
    file.rsplit_once('/')
        .is_some_and(|(parent, _)| parent.split('/').all(|part| !part.starts_with(['.', '_'])))
}
