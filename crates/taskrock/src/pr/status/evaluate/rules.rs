//! The rules about the pull request itself and its checks.

use super::Finding;
use crate::pr::snapshot::{CheckFact, CheckSource, PullSnapshot, counting};
use crate::pr::status::code::Code;
use crate::stack;

/// A conclusion that does not stop the merge.
const PASSING: [&str; 3] = ["success", "neutral", "skipped"];

pub(super) fn problems(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    let no_conclusion = snapshot
        .checks
        .iter()
        .filter(|check| check.completed && check.conclusion.is_none())
        .map(|check| format!("The check {} completed with no conclusion.", check.name));
    let items: Vec<String> = snapshot
        .problems
        .iter()
        .cloned()
        .chain(no_conclusion)
        .collect();
    if !items.is_empty() {
        out.push(
            Finding::new(
                Code::UnknownState,
                "taskrock could not read every fact of the pull request.",
                "run taskrock pr status again; when it repeats, file a taskrock Bug",
            )
            .items(items),
        );
    }
}

pub(super) fn base(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    if snapshot.base_ref != snapshot.default_branch {
        out.push(Finding::new(
            Code::BaseNotDefault,
            format!(
                "The base is {}, not the default branch {}.",
                snapshot.base_ref, snapshot.default_branch
            ),
            "taskrock pr merge of the base pull request retargets this one",
        ));
    }
}

/// A conflict, or the wait for GitHub to compute whether there is one.
pub(super) fn mergeability(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    if snapshot.mergeable == Some(false) || snapshot.mergeable_state == "dirty" {
        out.push(Finding::new(
            Code::Conflict,
            format!("The branch conflicts with {}.", snapshot.base_ref),
            format!(
                "merge origin/{} into the branch, resolve the conflicts and push",
                snapshot.base_ref
            ),
        ));
    } else if snapshot.mergeable.is_none() {
        out.push(Finding::new(
            Code::MergeabilityPending,
            "GitHub has not computed whether the branch merges.",
            "wait for GitHub, then run taskrock pr status again",
        ));
    }
}

/// The required checks, or every check when no required check can be read. With none
/// readable and no check on the head, CI has not started: a wait.
pub(super) fn checks(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    if snapshot.draft {
        return;
    }
    if snapshot.required_checks.is_empty() && snapshot.checks.is_empty() {
        out.push(Finding::new(
            Code::ChecksPending,
            "No check has started on the head yet.",
            "wait for the checks to start",
        ));
        return;
    }
    let listed: Vec<&str> = if snapshot.required_checks.is_empty() {
        snapshot
            .checks
            .iter()
            .map(|check| check.name.as_str())
            .collect()
    } else {
        snapshot
            .required_checks
            .iter()
            .map(String::as_str)
            .collect()
    };
    let mut names: Vec<&str> = Vec::new();
    for name in listed {
        if !names.contains(&name) {
            names.push(name);
        }
    }
    let (mut pending, mut failed) = (Vec::new(), Vec::new());
    for name in names {
        match standing(snapshot, name) {
            Standing::Passed => {}
            Standing::Pending => pending.push(name.to_owned()),
            Standing::Failed => failed.push(name.to_owned()),
            Standing::NotFromApp(app) => out.push(Finding::new(
                Code::RequiredCheckWrongApp,
                format!(
                    "The required check {name} has a passing result, but no check run from GitHub App {app}, which the rules require.",
                ),
                format!(
                    "run {name} from GitHub App {app}, then run taskrock pr status again; a commit status or the run of another app does not count"
                ),
            )),
        }
    }
    if !failed.is_empty() {
        out.push(
            Finding::new(
                Code::CheckFailed,
                format!("{} check(s) failed.", failed.len()),
                "fix the failed checks and push",
            )
            .items(failed),
        );
    }
    if !pending.is_empty() {
        out.push(
            Finding::new(
                Code::ChecksPending,
                format!("{} check(s) have not finished.", pending.len()),
                "wait for the checks to finish",
            )
            .items(pending),
        );
    }
}

/// Where one check that the gate lists stands.
enum Standing {
    Passed,
    Pending,
    Failed,
    /// Something of the name passed, but the app that a rule pins has no run of it.
    NotFromApp(u64),
}

/// The facts of `name` are the runs that count (`counting`) and its commit statuses. A pinned app
/// with no run is never passed: a commit status names no app, so it satisfies no pin.
fn standing(snapshot: &PullSnapshot, name: &str) -> Standing {
    let facts: Vec<&CheckFact> = snapshot.checks.iter().filter(|c| c.name == name).collect();
    if facts.iter().any(|check| !check.completed) {
        return Standing::Pending;
    }
    if facts.iter().any(|check| fails(check)) {
        return Standing::Failed;
    }
    let runs = &snapshot.check_sources;
    let missing = counting::per_rule(runs, &snapshot.required_check_apps, name)
        .into_iter()
        .find_map(|(pin, run)| pin.filter(|_| run.is_none()));
    let passed_elsewhere =
        || !facts.is_empty() || runs.iter().any(|run| run.name == name && passes(run));
    match missing {
        Some(app) if passed_elsewhere() => Standing::NotFromApp(app),
        Some(_) => Standing::Pending,
        None if facts.is_empty() => Standing::Pending,
        None => Standing::Passed,
    }
}

fn passes(run: &CheckSource) -> bool {
    run.completed
        && run
            .conclusion
            .as_deref()
            .is_some_and(|conclusion| PASSING.contains(&conclusion))
}

/// A completed check whose conclusion stops the merge. A missing conclusion is `unknown_state`.
fn fails(check: &CheckFact) -> bool {
    check
        .conclusion
        .as_deref()
        .is_some_and(|conclusion| !PASSING.contains(&conclusion))
}

pub(super) fn draft(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    if snapshot.draft {
        out.push(Finding::new(
            Code::Draft,
            "The pull request is a draft. Required checks are evaluated after it is marked ready.",
            "mark the pull request ready for review",
        ));
    }
}

/// A `feat/issue-<n>` branch needs the line `Closes #<n>` in the body.
pub(super) fn closes(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    let Some(number) = stack::issue_number(&snapshot.head_ref) else {
        return;
    };
    let line = format!("closes #{number}");
    if !snapshot
        .body
        .lines()
        .any(|l| l.trim().eq_ignore_ascii_case(&line))
    {
        out.push(Finding::new(
            Code::ClosesMissing,
            format!("The body has no line `Closes #{number}`."),
            format!("add the line `Closes #{number}` to the pull request body"),
        ));
    }
}

pub(super) fn queue(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    if snapshot.queue.entry.is_some() {
        out.push(Finding::new(
            Code::Queued,
            "The pull request is in the merge queue.",
            "wait for the merge queue",
        ));
    }
}

/// Only a rule of GitHub makes a thread that is posted after the read stop the merge, so a
/// base without it gets a note. `None` (the rules could not be read) says nothing.
pub(super) fn thread_resolution(snapshot: &PullSnapshot, out: &mut Vec<Finding>) {
    if snapshot.thread_resolution == Some(false) {
        out.push(Finding::new(
            Code::ThreadResolutionOff,
            format!(
                "The rulesets of {} do not require resolved review threads, so a thread that is posted after taskrock read the pull request does not stop GitHub from merging it.",
                snapshot.base_ref
            ),
            format!(
                "owner: turn on required_review_thread_resolution in the ruleset of {}",
                snapshot.base_ref
            ),
        ));
    }
}
