mod baseline;
mod blobs;
mod tracking;

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::Path;
use std::process::{Command, Output};

use super::graph::State;
use super::model::{Findings, Item, ItemHead, Plan, error};
use super::time::Timestamp;
use baseline::{Baseline, PriorItem, PriorItems};
use serde::Serialize;
use tracking::Steps;

const HEAD_FILE: &str = "PLAN.md";

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum History {
    Unavailable,
    Checked,
    Incomplete,
}

type CurrentItems<'a> = BTreeMap<&'a str, (&'a Item, &'a ItemHead)>;

pub(super) fn check(
    root: &Path,
    plan: &Plan,
    items: &[Item],
    states: &[State],
    out: &mut Findings,
) -> History {
    match check_revisions(root, plan, items, states, out) {
        Ok(history) => history,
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
    states: &[State],
    out: &mut Findings,
) -> io::Result<History> {
    if !root.is_dir() || !inside_git(root)? {
        return Ok(History::Unavailable);
    }
    let current = items
        .iter()
        .zip(states)
        .map(|(item, state)| (item.key(), (item, state.effective_head(item, items))))
        .collect();
    let mut history = History::Unavailable;
    for revision in baselines(root)? {
        let checked = match compare(root, plan, &current, &revision, out) {
            Ok(checked) => checked,
            Err(problem) => {
                Baseline::new(&revision, out).skip(HEAD_FILE, problem);
                History::Incomplete
            }
        };
        history = history.max(checked);
    }
    Ok(history)
}

fn inside_git(root: &Path) -> io::Result<bool> {
    let output = match git(root)
        .args(["rev-parse", "--is-inside-work-tree"])
        .output()
    {
        Ok(output) => output,
        Err(problem) if problem.kind() == io::ErrorKind::NotFound => {
            return if has_git_marker(root)? {
                Err(io::Error::new(
                    io::ErrorKind::NotFound,
                    "Git executable was not found for this checkout",
                ))
            } else {
                Ok(false)
            };
        }
        Err(problem) => return Err(problem),
    };
    if !output.status.success() {
        if output.stderr.starts_with(b"fatal: not a git repository") {
            return Ok(false);
        }
        return Err(git_error(&output));
    }
    Ok(output.stdout.trim_ascii() == b"true")
}

fn has_git_marker(root: &Path) -> io::Result<bool> {
    for directory in root.canonicalize()?.ancestors() {
        match directory.join(".git").symlink_metadata() {
            Ok(_) => return Ok(true),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(false)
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
    current: &CurrentItems<'_>,
    revision: &str,
    out: &mut Findings,
) -> io::Result<History> {
    let entries = blobs::tree(root, revision)?;
    if !entries.iter().any(|entry| entry.file == HEAD_FILE) {
        return Ok(History::Unavailable);
    }
    let texts = blobs::read(root, &entries)?;
    let retired: BTreeSet<&str> = plan.head.retired_keys.iter().map(String::as_str).collect();
    let mut prior = PriorItems::new();
    let mut baseline = Baseline::new(revision, out);
    for (entry, text) in entries.iter().zip(&texts) {
        let file = &entry.file;
        let Some(head) = baseline.read(file, text.as_deref().map_err(|&reason| reason)) else {
            continue;
        };
        if file == HEAD_FILE {
            compare_plan(plan, &head, &retired, &mut baseline);
        } else if let Some((key, before)) = baseline.item(file, &head) {
            baseline.insert(&mut prior, key, before);
        }
    }
    for (key, before) in &prior {
        let Some(before) = before else { continue };
        if let Some(&(item, after)) = current.get(key.as_str()) {
            compare_type(item, before, baseline.out);
            if let Some(effective) = baseline.effective(before, &prior) {
                if before.same_source(item) {
                    compare_deadline(item, after, effective, baseline.out);
                    if item.head.tracks.is_some() {
                        kept(item, &item.head, before, baseline.out);
                    }
                } else {
                    let left = current.get(before.source(key)).map(|&(left, _)| &left.head);
                    let steps = Steps::new(&item.head, after, left, &prior);
                    tracking::compare(item, after, effective, &steps, baseline.out);
                }
            }
        } else if !retired.contains(key.as_str()) {
            error(
                baseline.out,
                HEAD_FILE,
                1,
                "history-retired",
                format_args!("{key} disappeared without a retirement"),
            );
        }
    }
    Ok(if baseline.incomplete {
        History::Incomplete
    } else {
        History::Checked
    })
}

fn compare_plan(
    plan: &Plan,
    before: &toml::Table,
    retired: &BTreeSet<&str>,
    baseline: &mut Baseline<'_>,
) {
    match baseline.field::<String>(HEAD_FILE, before, "id") {
        Ok(Some(id)) if id != plan.head.id => error(
            baseline.out,
            HEAD_FILE,
            1,
            "history-id",
            "the plan ID differs from its previous Git tree",
        ),
        Ok(None) => baseline.skip(HEAD_FILE, "the old plan has no ID"),
        _ => {}
    }
    if let Ok(Some(keys)) = baseline.field::<Vec<String>>(HEAD_FILE, before, "retired_keys") {
        for key in keys {
            if !retired.contains(key.as_str()) {
                error(
                    baseline.out,
                    HEAD_FILE,
                    1,
                    "history-retired",
                    format_args!("{key} was already retired"),
                );
            }
        }
    }
}

fn compare_type(item: &Item, before: &PriorItem<'_>, out: &mut Findings) {
    if before.kind.is_some_and(|kind| kind != item.head.kind) {
        item.finding(
            out,
            "history-type",
            "the previous Git tree used this key for a different item type",
        );
    }
}

fn kept(item: &Item, after: &ItemHead, before: &PriorItem<'_>, out: &mut Findings) -> bool {
    let kept = before
        .moves
        .as_ref()
        .is_none_or(|moves| after.moves.starts_with(moves));
    if !kept {
        item.finding(
            out,
            "history-move",
            "previous deadline moves must remain unchanged and in order",
        );
    }
    kept
}

fn compare_deadline(item: &Item, after: &ItemHead, before: &PriorItem<'_>, out: &mut Findings) {
    let Some(moves) = before
        .moves
        .as_ref()
        .filter(|_| kept(item, after, before, out))
    else {
        return;
    };
    let Some(deadline) = before.deadline.as_ref().map(super::time::Endpoint::nanos) else {
        return;
    };
    if let Some(next) = after.moves.get(moves.len()) {
        if next.from.nanos() != deadline {
            item.finding(
                out,
                "history-move",
                "new moves must start at the previous effective deadline",
            );
        }
    } else if after.deadline.as_ref().map(Timestamp::nanos) != deadline {
        item.finding(
            out,
            "history-move",
            "a deadline change needs a move from the previous effective deadline",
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
