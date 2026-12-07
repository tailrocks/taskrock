//! The independent review of the head: one test for each rule of the design.

use super::{HEAD, NOW, State, Verdict, codes, evaluate, link, ready, verdict};
use crate::config::{self, Config, Required, Reviewer, ReviewerKind};
use crate::pr::snapshot::{BotReview, BotState, BotStatus, PullSnapshot, ReviewRequest, Timestamp};

pub(super) const CODEX: &str = "chatgpt-codex-connector[bot]";
/// `stuck_after_minutes` of the default config, in seconds.
pub(super) const STUCK: i64 = 30 * 60;

pub(super) fn old() -> String {
    "f".repeat(40)
}

pub(super) fn ago(seconds: i64) -> Timestamp {
    Timestamp(NOW.0 - seconds)
}

/// The default config where `required` reviewers must attest the head.
fn needing(required: u32) -> Config {
    let mut config = config::default();
    config.review.independent.required = Required::Count(required);
    config
}

pub(super) fn judged(snapshot: &PullSnapshot, config: &Config) -> Verdict {
    evaluate(snapshot, config, &link())
}

fn part(sha: &str, status: BotStatus, findings: Option<bool>) -> BotReview {
    BotReview {
        sha: sha.to_owned(),
        status,
        findings: findings.or(Some(false)),
        has_any_findings: Some(false),
    }
}

/// A state of `login` whose code and security reviews are both on `sha`.
pub(super) fn state(
    login: &str,
    sha: &str,
    status: BotStatus,
    findings: Option<bool>,
    seen: Timestamp,
) -> BotState {
    BotState {
        login: login.to_owned(),
        code: part(sha, status, findings),
        security: part(sha, status, findings),
        seen_at: seen,
    }
}

pub(super) fn done(login: &str, sha: &str) -> BotState {
    state(login, sha, BotStatus::Completed, None, ago(60))
}

pub(super) fn with(state: BotState) -> PullSnapshot {
    let mut snapshot = ready();
    if state.login.ends_with("[bot]") {
        snapshot
            .review_ledger
            .receipts
            .push(crate::pr::snapshot::ReviewReceipt {
                id: "R".to_owned(),
                login: state.login.clone(),
                head: Some(state.code.sha.clone()),
                inline_comments: 1,
                is_receipt: true,
            });
    }
    snapshot.bot_states = vec![state];
    snapshot
}

pub(super) fn request(head: &str, login: &str, at: Timestamp) -> ReviewRequest {
    ReviewRequest {
        login: login.to_owned(),
        head: head.to_owned(),
        at,
    }
}

fn second_reviewer(config: &mut Config) {
    config.review.independent.reviewers.push(Reviewer {
        login: "second[bot]".to_owned(),
        kind: ReviewerKind::CodexState,
        request: None,
    });
}

#[test]
fn independent_i2_a_completed_review_of_the_head_by_the_configured_login_satisfies() {
    let verdict = judged(&with(done(CODEX, HEAD)), &needing(1));
    assert_eq!((verdict.state, verdict.findings), (State::Ready, vec![]));
}

#[test]
fn independent_i2_the_same_state_from_the_shared_login_does_not_satisfy() {
    let verdict = judged(&with(done("the-shared-agent", HEAD)), &needing(1));
    assert_eq!(codes(&verdict), ["bot_review_missing"]);
    assert_eq!(verdict.state, State::Blocked);
    assert_eq!(
        verdict.next,
        "taskrock pr request-review https://github.com/o/r/pull/9"
    );
}

#[test]
fn independent_i2_a_pass_verdict_of_the_shared_login_does_not_satisfy() {
    let mut snapshot = ready();
    snapshot.verdicts = vec![verdict(true, HEAD, 1)];
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_missing"]
    );
}

#[test]
fn independent_i2_a_review_of_an_older_head_is_missing_at_any_time() {
    for now in [NOW, Timestamp(NOW.0 + 10 * 365 * 86_400)] {
        let mut snapshot = with(done(CODEX, &old()));
        snapshot.read_at = now;
        let verdict = judged(&snapshot, &needing(1));
        assert_eq!(codes(&verdict), ["bot_review_missing"], "{now:?}");
        assert!(
            verdict.findings[0]
                .detail
                .contains("earlier review activity")
        );
    }
}

#[test]
fn independent_i2_both_reviews_of_the_head_must_complete() {
    let mut half = done(CODEX, HEAD);
    half.security = part(&old(), BotStatus::Completed, None);
    assert_eq!(
        codes(&judged(&with(half), &needing(1))),
        ["bot_review_pending"]
    );
    let mut running = done(CODEX, HEAD);
    running.code.status = BotStatus::Running;
    assert_eq!(
        codes(&judged(&with(running), &needing(1))),
        ["bot_review_pending"]
    );
}

#[test]
fn independent_i2_required_two_needs_two_distinct_logins() {
    let mut config = needing(2);
    second_reviewer(&mut config);
    let mut snapshot = with(done(CODEX, HEAD));
    let verdict = judged(&snapshot, &config);
    assert_eq!(codes(&verdict), ["bot_review_missing"]);
    assert!(verdict.findings[0].detail.contains("second[bot]"));
    snapshot.bot_states.push(done("second[bot]", HEAD));
    snapshot
        .review_ledger
        .receipts
        .extend(with(done("second[bot]", HEAD)).review_ledger.receipts);
    assert_eq!(judged(&snapshot, &config).findings, []);
}

#[test]
fn independent_i2_the_requirement_applies_only_to_the_listed_repositories() {
    let mut config = needing(1);
    config.review.independent.repos = vec!["other".to_owned()];
    assert_eq!(judged(&ready(), &config).findings, []);
    config.review.independent.repos = vec!["R".to_owned()];
    assert_eq!(codes(&judged(&ready(), &config)), ["bot_review_missing"]);
}

#[test]
fn independent_i3_findings_on_the_head_block_a_completed_review() {
    for required in [0, 1] {
        let found = state(CODEX, HEAD, BotStatus::Completed, Some(true), ago(60));
        let verdict = judged(&with(found), &needing(required));
        assert_eq!(
            codes(&verdict),
            ["bot_review_findings"],
            "required {required}"
        );
        assert_eq!(verdict.state, State::Blocked);
    }
}

#[test]
fn independent_i3_no_findings_do_not_block() {
    let seen = state(CODEX, HEAD, BotStatus::Completed, Some(false), ago(60));
    assert_eq!(judged(&with(seen), &needing(1)).findings, []);
}

#[test]
fn independent_i3_findings_of_an_older_head_do_not_count() {
    let found = state(CODEX, &old(), BotStatus::Completed, Some(true), ago(60));
    assert_eq!(
        codes(&judged(&with(found), &needing(1))),
        ["bot_review_missing"]
    );
}

#[test]
fn independent_i4_a_running_review_waits_until_stuck_after_and_then_blocks() {
    let running = |seen| state(CODEX, HEAD, BotStatus::Running, None, seen);
    let verdict = judged(&with(running(ago(STUCK - 1))), &needing(1));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_pending"], State::Waiting)
    );
    let verdict = judged(&with(running(ago(STUCK))), &needing(1));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_stuck"], State::Blocked)
    );
}

#[test]
fn independent_i4_a_request_waits_until_stuck_after_and_then_blocks() {
    let mut snapshot = ready();
    snapshot.requests = vec![request(HEAD, CODEX, ago(STUCK - 1))];
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_pending"]
    );
    snapshot.requests = vec![request(HEAD, CODEX, ago(STUCK))];
    let verdict = judged(&snapshot, &needing(1));
    assert_eq!(codes(&verdict), ["bot_review_stuck"]);
    assert!(
        verdict
            .next
            .contains("request-review https://github.com/o/r/pull/9 --again")
    );
}

#[test]
fn independent_i4_a_request_for_another_head_or_login_starts_no_wait() {
    let mut snapshot = ready();
    snapshot.requests = vec![
        request(&old(), CODEX, ago(5)),
        request(HEAD, "other[bot]", ago(5)),
    ];
    assert_eq!(
        codes(&judged(&snapshot, &needing(1))),
        ["bot_review_missing"]
    );
}

#[test]
fn independent_i4_a_stuck_review_is_never_a_pass() {
    let seen = state(CODEX, HEAD, BotStatus::Running, None, ago(100 * STUCK));
    assert_eq!(
        codes(&judged(&with(seen), &needing(1))),
        ["bot_review_stuck"]
    );
}

#[test]
fn independent_i6_a_stale_review_is_a_note_and_the_pull_request_is_ready() {
    let verdict = judged(&with(done(CODEX, &old())), &needing(0));
    assert_eq!(codes(&verdict), ["bot_review_stale"]);
    assert_eq!(verdict.state, State::Ready);
    assert_eq!(
        verdict.next,
        "taskrock pr merge https://github.com/o/r/pull/9"
    );
}

#[test]
fn independent_i6_a_stuck_advisory_review_is_a_note() {
    let seen = state(CODEX, HEAD, BotStatus::Running, None, ago(STUCK));
    let verdict = judged(&with(seen), &needing(0));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["bot_review_stale"], State::Ready)
    );
}

#[test]
fn independent_i6_an_advisory_review_in_flight_waits_and_a_silent_bot_says_nothing() {
    let running = state(CODEX, HEAD, BotStatus::Running, None, ago(60));
    assert_eq!(
        codes(&judged(&with(running), &needing(0))),
        ["bot_review_pending"]
    );
    assert_eq!(judged(&ready(), &needing(0)).findings, []);
}

#[test]
fn independent_i6_findings_block_when_the_review_is_advisory() {
    let found = state(CODEX, HEAD, BotStatus::Running, Some(true), ago(60));
    assert_eq!(
        codes(&judged(&with(found), &needing(0))),
        ["bot_review_findings"]
    );
}

#[test]
fn independent_a_draft_owes_no_review() {
    let mut snapshot = ready();
    snapshot.draft = true;
    assert_eq!(codes(&judged(&snapshot, &needing(1))), ["draft"]);
}

#[test]
fn independent_i7_bot_runs_do_not_use_up_the_rounds() {
    let mut snapshot = ready();
    snapshot.verdicts = vec![
        verdict(false, &old(), 1),
        verdict(false, &"e".repeat(40), 2),
    ];
    snapshot.bot_states = ["a", "b", "c"].map(|c| done(CODEX, &c.repeat(40))).to_vec();
    snapshot.requests = ["a", "b", "c"]
        .map(|c| request(&c.repeat(40), CODEX, ago(60)))
        .to_vec();
    let verdict = judged(&snapshot, &needing(1));
    assert_eq!(config::default().review.max_rounds, 3);
    assert!(
        !codes(&verdict).contains(&"rounds_exhausted"),
        "{:?}",
        codes(&verdict)
    );
}

#[test]
fn independent_a_base_without_thread_resolution_is_a_note_that_never_blocks() {
    let mut snapshot = ready();
    snapshot.thread_resolution = Some(false);
    let verdict = judged(&snapshot, &needing(0));
    assert_eq!(
        (codes(&verdict), verdict.state),
        (vec!["thread_resolution_off"], State::Ready)
    );
    for known in [Some(true), None] {
        snapshot.thread_resolution = known;
        assert_eq!(judged(&snapshot, &needing(0)).findings, []);
    }
}
