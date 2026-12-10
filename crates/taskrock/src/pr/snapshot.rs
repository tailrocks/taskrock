//! One read of a pull request: every fact that `pr status`, `pr threads` and
//! `pr merge` need, or the reason why a fact could not be read.

use crate::config::Reviewer;
use crate::error::Error;
use crate::gh::Gh;
use crate::link::PullLink;

mod comments;
pub(super) mod counting;
mod graph;
mod ledger;
mod rest;
mod time;

pub use comments::request_marker;
pub use ledger::{ReviewActor, ReviewChange, ReviewChangeKind, ReviewLedger};
pub use time::Timestamp;

#[cfg(test)]
pub(crate) mod case_tests;
#[cfg(test)]
mod clock_tests;
#[cfg(test)]
mod comments_tests;
#[cfg(test)]
mod facts_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod verdict_tests;

/// Where a pull request is in its life.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullState {
    Open,
    Closed,
    Merged,
}

/// One check run or commit status of the head commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckFact {
    pub name: String,
    pub completed: bool,
    pub conclusion: Option<String>,
}

/// A required check context and the GitHub App allowed to provide it, when pinned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RequiredCheckFact {
    pub context: String,
    pub integration_id: Option<u64>,
}

/// One check run of the head commit, with its app and outcome, and what the workflow veto needs to
/// map it to its run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckSource {
    pub id: u64,
    pub name: String,
    pub app_slug: Option<String>,
    pub app_id: Option<u64>,
    pub suite_id: Option<u64>,
    pub completed: bool,
    pub conclusion: Option<String>,
}

/// A `VERDICT: PASS|FAIL head=<sha>` line at the end of a review that has a `Reviewer:` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerdictFact {
    pub pass: bool,
    pub head: String,
    /// When the review was submitted.
    pub at: String,
}

/// One review thread with the text of its comments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadFact {
    pub id: String,
    pub resolved: bool,
    pub url: String,
    pub first_comment_id: u64,
    pub first_author: String,
    pub first_is_bot: bool,
    pub first_body: String,
    /// The head that the first comment was written on. `None` when GitHub has no such commit.
    pub first_commit: Option<String>,
    pub bodies: Vec<String>,
}

/// The place of a pull request in the merge queue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueEntry {
    pub state: String,
    pub position: Option<u64>,
}

/// Whether the base branch has a merge queue, and where the pull request is in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QueueFact {
    pub has_queue: bool,
    pub entry: Option<QueueEntry>,
}

/// How far one review of a bot is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BotStatus {
    Running,
    Completed,
    Failed,
}

/// One review that a bot records for a commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BotReview {
    pub sha: String,
    pub status: BotStatus,
    /// `has_unresolved_findings`: `None` when the bot has not said.
    pub findings: Option<bool>,
    pub has_any_findings: Option<bool>,
}

/// The review state that a bot keeps in one comment, with the author that GitHub set and the
/// last time GitHub saw the comment change. A bot state is kept only if the bot wrote it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BotState {
    pub login: String,
    pub code: BotReview,
    pub security: BotReview,
    pub seen_at: Timestamp,
}

/// A state comment of a configured reviewer that does not parse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnreadableState {
    pub login: String,
    pub error: String,
}

/// A request for a review that `taskrock pr request-review` posted for one head and one login.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewRequest {
    pub login: String,
    pub head: String,
    pub at: Timestamp,
}

/// Everything one read of a pull request found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PullSnapshot {
    pub number: u64,
    pub node_id: String,
    pub state: PullState,
    pub merge_commit: Option<String>,
    pub draft: bool,
    pub body: String,
    pub base_ref: String,
    pub head_ref: String,
    pub head_repo: Option<String>,
    pub head_sha: String,
    pub default_branch: String,
    pub cross_repository: bool,
    pub mergeable: Option<bool>,
    pub mergeable_state: String,
    /// The check runs that count (`counting`), then the commit statuses.
    pub checks: Vec<CheckFact>,
    /// Every check run that was read, whether it counts or not. Complete only when `problems`
    /// says nothing about the check runs.
    pub check_sources: Vec<CheckSource>,
    pub required_checks: Vec<String>,
    pub required_check_apps: Vec<RequiredCheckFact>,
    pub verdicts: Vec<VerdictFact>,
    pub threads: Vec<ThreadFact>,
    pub queue: QueueFact,
    /// The review states in the summary comments of the configured reviewers, in the order of the
    /// comments. A reviewer keeps one: a second one is judged as a state that cannot be read.
    pub bot_states: Vec<BotState>,
    pub unreadable_states: Vec<UnreadableState>,
    pub review_ledger: ReviewLedger,
    pub requests: Vec<ReviewRequest>,
    /// Since when a review of the head can be expected: the later of the creation of its earliest
    /// check suite and the last time the pull request was marked ready for review. `None` when
    /// there are no suites.
    pub head_since: Option<Timestamp>,
    /// The `Date` of the answer of GitHub to the read of the pull request: the time of GitHub, never
    /// the time of this machine.
    pub read_at: Timestamp,
    /// Whether the rules of the base branch wait for the review threads to be resolved.
    pub thread_resolution: Option<bool>,
    /// One sentence for each fact that could not be read in full.
    pub problems: Vec<String>,
    /// The sentences of `problems` that say the review threads were not read in full. Empty
    /// when they were: a thread or a marker can hide behind each of them.
    pub threads_unread: Vec<String>,
}

/// Read the pull request, including its review threads, merge queue and review ledger. Review
/// states are taken only from the comments of `reviewers`.
///
/// # Errors
///
/// Returns the error of the read of `pulls/<n>`. Every other read that fails
/// adds one sentence to `problems` instead.
pub fn read(gh: &dyn Gh, link: &PullLink, reviewers: &[Reviewer]) -> Result<PullSnapshot, Error> {
    let mut snapshot = rest::pull(gh, link)?;
    let (head, base) = (snapshot.head_sha.clone(), snapshot.base_ref.clone());
    let mut problems = std::mem::take(&mut snapshot.problems);
    let runs = rest::check_runs(gh, link, &head, &mut problems);
    snapshot.check_sources = settle(runs, "check runs", &mut problems);
    let suite = settle(
        rest::check_suites(gh, link, &head),
        "check suites",
        &mut problems,
    );
    // A draft is not reviewed, so the wait for its head starts when it is marked ready.
    snapshot.head_since = suite.map(|suite| {
        let ready = rest::ready_for_review(gh, link);
        settle(ready, "issue events", &mut problems).map_or(suite, |ready| ready.max(suite))
    });
    let statuses = rest::statuses(gh, link, &head, &mut problems);
    let statuses = settle(statuses, "commit statuses", &mut problems);
    let rules = settle(rest::rules(gh, link, &base), "branch rules", &mut problems);
    snapshot.required_checks = rules.required_checks;
    snapshot.thread_resolution = rules.thread_resolution;
    snapshot.required_check_apps = rules.required_check_apps;
    snapshot.checks = counting::facts(&snapshot.check_sources, &snapshot.required_check_apps);
    snapshot.checks.extend(statuses);
    let reviews = settle(rest::reviews(gh, link), "reviews", &mut problems);
    snapshot.verdicts = reviews;
    snapshot.verdicts.sort_by(|a, b| a.at.cmp(&b.at));
    let ledger = ledger::read(gh, link, reviewers);
    let ledger = settle(ledger, "review ledger", &mut problems);
    snapshot.bot_states = ledger.comments.states;
    snapshot.requests = ledger.comments.requests;
    snapshot.review_ledger = ledger.facts;
    snapshot.unreadable_states = ledger.comments.unreadable;
    let found = graph::read(gh, link, &base, &mut problems);
    let graph = found.unwrap_or_else(|error| {
        graph::Graph::failed(unreadable("review threads and the merge queue", &error))
    });
    problems.extend(graph.unread.iter().cloned());
    snapshot.threads_unread = graph.unread;
    snapshot.threads = graph.threads;
    snapshot.queue = QueueFact {
        has_queue: graph.has_queue || rules.merge_queue,
        entry: graph.entry,
    };
    snapshot.problems = problems;
    Ok(snapshot)
}

/// The value of a read, or its default and one sentence in `problems`.
fn settle<T: Default>(result: Result<T, Error>, what: &str, problems: &mut Vec<String>) -> T {
    result.unwrap_or_else(|error| {
        problems.push(unreadable(what, &error));
        T::default()
    })
}

fn unreadable(what: &str, error: &Error) -> String {
    format!("The {what} could not be read: {error}.")
}
