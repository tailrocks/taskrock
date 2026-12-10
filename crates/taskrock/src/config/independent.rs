//! The independent review of a pull request head: who may attest it and how many must.

/// The login of the Codex connector. GitHub sets the author of a comment, and no user account
/// can hold a login that ends in `[bot]`, so a user cannot post a comment as this author. A user
/// with write access can still edit the comment, so the snapshot also requires that nobody but this
/// App ever edited it (`pr::snapshot::ledger`).
pub const CODEX_LOGIN: &str = "chatgpt-codex-connector[bot]";

/// How a reviewer records its review of a head.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewerKind {
    /// The hidden `codex-review-state` comment of the Codex connector.
    CodexState,
}

/// One identity that can attest a head, and how to ask it for a review.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reviewer {
    /// The author of the comment, as GitHub sets it.
    pub login: String,
    pub kind: ReviewerKind,
    /// The comment that asks for a review. `None` when the reviewer cannot be asked.
    pub request: Option<String>,
}

/// TOML `[review.independent]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndependentReview {
    /// How many reviewers must attest every head. `None`, the default: taskrock judges no bot
    /// review. `Some(0)`: bot reviews are advisory.
    pub required: Option<u32>,
    /// Minutes after which a review that was requested or started, and has not ended, blocks.
    pub stuck_after_minutes: u32,
    /// Repositories of the owner where `required` applies. Empty: every repository. Only with
    /// an explicit `required`.
    pub repos: Vec<String>,
    /// TOML `[[review.independent.reviewer]]`.
    pub reviewers: Vec<Reviewer>,
}

impl Default for IndependentReview {
    fn default() -> Self {
        Self {
            required: None,
            stuck_after_minutes: 30,
            repos: Vec::new(),
            reviewers: vec![Reviewer {
                login: CODEX_LOGIN.to_owned(),
                kind: ReviewerKind::CodexState,
                request: Some("@codex review".to_owned()),
            }],
        }
    }
}

impl IndependentReview {
    /// `required` where `repos` names `repo` or is empty, else `None`.
    #[must_use]
    pub fn required_in(&self, repo: &str) -> Option<u32> {
        let listed =
            self.repos.is_empty() || self.repos.iter().any(|r| r.eq_ignore_ascii_case(repo));
        self.required.filter(|_| listed)
    }
}
