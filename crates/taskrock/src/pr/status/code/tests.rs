//! The table of codes: name, kind and owner, in rank order.

use super::Code::{self, *};
use crate::pr::status::evaluate::Kind::{self, Blocker, Note, Wait};

const TABLE: [(Code, &str, Kind, &str); 25] = [
    (PrNotOpen, "pr_not_open", Blocker, "human"),
    (UnknownState, "unknown_state", Blocker, "taskrock"),
    (BaseNotDefault, "base_not_default", Blocker, "taskrock"),
    (Conflict, "conflict", Blocker, "builder"),
    (RoundsExhausted, "rounds_exhausted", Blocker, "human"),
    (ThreadsBlocking, "threads_blocking", Blocker, "reviewer"),
    (ThreadsHuman, "threads_human", Blocker, "human"),
    (ThreadsDeferrable, "threads_deferrable", Blocker, "taskrock"),
    (CheckFailed, "check_failed", Blocker, "builder"),
    (VerdictFailed, "verdict_failed", Blocker, "builder"),
    (VerdictMissing, "verdict_missing", Blocker, "reviewer"),
    (BotReviewFailed, "bot_review_failed", Blocker, "human"),
    (BotReviewTampered, "bot_review_tampered", Blocker, "human"),
    (BotReviewFindings, "bot_review_findings", Blocker, "builder"),
    (BotReviewStuck, "bot_review_stuck", Blocker, "human"),
    (BotReviewMissing, "bot_review_missing", Blocker, "reviewer"),
    (Draft, "draft", Blocker, "builder"),
    (ClosesMissing, "closes_missing", Blocker, "builder"),
    (MergeabilityPending, "mergeability_pending", Wait, "github"),
    (BotReviewPending, "bot_review_pending", Wait, "bot"),
    (ChecksPending, "checks_pending", Wait, "ci"),
    (
        RequiredCheckWrongApp,
        "required_check_wrong_app",
        Wait,
        "ci",
    ),
    (Queued, "queued", Wait, "taskrock"),
    (BotReviewStale, "bot_review_stale", Note, "bot"),
    (ThreadResolutionOff, "thread_resolution_off", Note, "owner"),
];

#[test]
fn evaluate_code_table_pins_name_kind_and_owner_in_rank_order() {
    for (rank, (code, name, kind, owner)) in TABLE.into_iter().enumerate() {
        assert_eq!(code as usize, rank, "{name} has the wrong rank");
        assert_eq!(code.as_str(), name);
        assert_eq!(code.kind(), kind, "{name}");
        assert_eq!(code.owner(), owner, "{name}");
    }
}
