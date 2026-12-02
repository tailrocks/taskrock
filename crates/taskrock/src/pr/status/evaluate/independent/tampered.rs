//! Contradictions and changes to review records.

use super::state_for_head;
use crate::config::Reviewer;
use crate::pr::snapshot::{BotStatus, PullSnapshot};

pub(super) fn tampered(snapshot: &PullSnapshot, reviewer: &Reviewer, _trusted: &[String]) -> bool {
    let same = |login: &str| login.eq_ignore_ascii_case(&reviewer.login);
    if snapshot
        .review_ledger
        .changes
        .iter()
        .filter(|change| same(&change.login))
        .any(|change| {
            !change.actor.as_ref().is_some_and(|actor| {
                actor.is_bot
                    && (same(&actor.login)
                        || format!("{}[bot]", actor.login).eq_ignore_ascii_case(&reviewer.login))
            })
        })
    {
        return true;
    }
    let receipts: Vec<_> = snapshot
        .review_ledger
        .receipts
        .iter()
        .filter(|receipt| {
            same(&receipt.login)
                && receipt.is_receipt
                && receipt
                    .head
                    .as_deref()
                    .is_some_and(|head| head.eq_ignore_ascii_case(&snapshot.head_sha))
        })
        .collect();
    if receipts.is_empty() {
        return false;
    }
    let Some(state) = state_for_head(snapshot, reviewer) else {
        return true;
    };
    if [&state.code, &state.security].iter().any(|review| {
        review.sha.eq_ignore_ascii_case(&snapshot.head_sha)
            && review.status == BotStatus::Completed
            && (review.findings.is_none() || review.has_any_findings.is_none())
    }) {
        return true;
    }
    let findings = [&state.code, &state.security].iter().any(|review| {
        review.sha.eq_ignore_ascii_case(&snapshot.head_sha) && review.has_any_findings == Some(true)
    });
    findings && receipts.iter().all(|receipt| receipt.inline_comments == 0)
}
