mod blobs;

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::Path;
use std::process::{Command, Output};

use super::files::portable_relative;
use super::model::{Findings, Item, Plan, error};
use super::parse;
use super::time::Timestamp;

const HEAD_FILE: &str = "PLAN.md";

pub(super) fn check(root: &Path, plan: &Plan, items: &[Item], out: &mut Findings) {
    if !root.ancestors().any(|folder| folder.join(".git").exists()) {
        return;
    }
    let revisions = match baselines(root) {
        Ok(revisions) => revisions,
        Err(problem) => {
            error(out, HEAD_FILE, 1, "history-read", problem);
            return;
        }
    };
    for revision in revisions {
        if let Err(problem) = compare(root, plan, items, &revision, out) {
            error(out, HEAD_FILE, 1, "history-read", problem);
        }
    }
}

fn baselines(root: &Path) -> io::Result<BTreeSet<String>> {
    let mut revisions = BTreeSet::new();
    let Some(head) = revision(root, "HEAD")? else {
        return Ok(revisions);
    };
    revisions.extend(revision(root, "HEAD^")?);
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
) -> io::Result<()> {
    let entries = blobs::tree(root, revision)?;
    if !entries.iter().any(|(file, _)| file == HEAD_FILE) {
        return Ok(());
    }
    let texts = blobs::read(root, &entries)?;
    let by_key: BTreeMap<&str, &Item> = items.iter().map(|item| (item.key(), item)).collect();
    let retired: BTreeSet<&str> = plan.head.retired_keys.iter().map(String::as_str).collect();
    for ((file, _), text) in entries.iter().zip(&texts) {
        if file == HEAD_FILE {
            if let Some(before) = parse::plan(file, text, out) {
                if before.head.id != plan.head.id {
                    error(
                        out,
                        HEAD_FILE,
                        1,
                        "history-id",
                        "the plan ID differs from its previous Git tree",
                    );
                }
                for key in &before.head.retired_keys {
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
        } else if let Some(before) = parse::prior_item(file, text, out) {
            let key = before.key.get_ref();
            if let Some(item) = by_key.get(key.as_str()) {
                compare_item(item, &before, out);
            } else if !retired.contains(key.as_str()) {
                error(
                    out,
                    HEAD_FILE,
                    1,
                    "history-retired",
                    format_args!("{key} disappeared without a retirement"),
                );
            }
        }
    }
    Ok(())
}

fn compare_item(item: &Item, before: &super::model::ItemHead, out: &mut Findings) {
    let after = &item.head;
    if before.kind != after.kind {
        item.finding(
            out,
            "history-type",
            "the previous Git tree used this key for a different item type",
        );
    }
    if !after.moves.starts_with(&before.moves) {
        item.finding(
            out,
            "history-move",
            "previous deadline moves must remain unchanged and in order",
        );
        return;
    }
    let deadline = before.deadline.as_ref().map(Timestamp::nanos);
    if let Some(next) = after.moves.get(before.moves.len()) {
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
