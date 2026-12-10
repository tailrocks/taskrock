//! The reasons a pull request is not ready, in the order they are reported.

use super::evaluate::Kind;

#[cfg(test)]
mod tests;

/// One reason, in rank order: the blockers first, then the waits, then the notes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Code {
    PrNotOpen,
    UnknownState,
    BaseNotDefault,
    Conflict,
    RoundsExhausted,
    ThreadsBlocking,
    ThreadsHuman,
    ThreadsDeferrable,
    CheckFailed,
    VerdictFailed,
    VerdictMissing,
    BotReviewFailed,
    BotReviewTampered,
    BotReviewFindings,
    BotReviewStuck,
    BotReviewMissing,
    Draft,
    ClosesMissing,
    MergeabilityPending,
    BotReviewPending,
    ChecksPending,
    RequiredCheckWrongApp,
    Queued,
    BotReviewStale,
    ThreadResolutionOff,
}

impl Code {
    /// The name that the output prints.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        self.row().0
    }

    /// Whether the code stops the merge, waits, or only informs.
    #[must_use]
    pub const fn kind(self) -> Kind {
        self.row().1
    }

    /// Who acts on it.
    #[must_use]
    pub const fn owner(self) -> &'static str {
        self.row().2
    }

    const fn row(self) -> (&'static str, Kind, &'static str) {
        use Kind::{Blocker, Note, Wait};
        match self {
            Self::PrNotOpen => ("pr_not_open", Blocker, "human"),
            Self::UnknownState => ("unknown_state", Blocker, "taskrock"),
            Self::BaseNotDefault => ("base_not_default", Blocker, "taskrock"),
            Self::Conflict => ("conflict", Blocker, "builder"),
            Self::RoundsExhausted => ("rounds_exhausted", Blocker, "human"),
            Self::ThreadsBlocking => ("threads_blocking", Blocker, "reviewer"),
            Self::ThreadsHuman => ("threads_human", Blocker, "human"),
            Self::ThreadsDeferrable => ("threads_deferrable", Blocker, "taskrock"),
            Self::CheckFailed => ("check_failed", Blocker, "builder"),
            Self::VerdictFailed => ("verdict_failed", Blocker, "builder"),
            Self::VerdictMissing => ("verdict_missing", Blocker, "reviewer"),
            Self::BotReviewFailed => ("bot_review_failed", Blocker, "human"),
            Self::BotReviewTampered => ("bot_review_tampered", Blocker, "human"),
            Self::BotReviewFindings => ("bot_review_findings", Blocker, "builder"),
            Self::BotReviewStuck => ("bot_review_stuck", Blocker, "human"),
            Self::BotReviewMissing => ("bot_review_missing", Blocker, "reviewer"),
            Self::Draft => ("draft", Blocker, "builder"),
            Self::ClosesMissing => ("closes_missing", Blocker, "builder"),
            Self::MergeabilityPending => ("mergeability_pending", Wait, "github"),
            Self::BotReviewPending => ("bot_review_pending", Wait, "bot"),
            Self::ChecksPending => ("checks_pending", Wait, "ci"),
            Self::RequiredCheckWrongApp => ("required_check_wrong_app", Wait, "ci"),
            Self::Queued => ("queued", Wait, "taskrock"),
            Self::BotReviewStale => ("bot_review_stale", Note, "bot"),
            Self::ThreadResolutionOff => ("thread_resolution_off", Note, "owner"),
        }
    }
}
