//! The independent review of a pull request head: who may attest it and how many must.

/// The login of the Codex connector. GitHub sets the author of a comment, and no user account
/// can hold a login that ends in `[bot]`, so a user cannot post a comment as this author. A user
/// with write access can still edit the comment, so the snapshot also requires that this App
/// wrote the body last (`pr::snapshot::comments`).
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

/// How many reviewers must attest a head.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Required {
    /// The default, and what taskrock did before `required` existed: a reviewer that has reviewed
    /// or been asked on this pull request must attest every head, and a review that is still
    /// owed after `stuck_after_minutes` blocks. A reviewer that never reviewed the pull request
    /// is not waited for.
    #[default]
    Seen,
    /// This many reviewers must attest every head. `Count(0)` makes bot reviews advisory: the
    /// owner chose it, and a head that no bot has reviewed can merge.
    Count(u32),
}

/// TOML `[review.independent]`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IndependentReview {
    /// What the owner required. Without the key it is [`Required::Seen`].
    pub required: Required,
    /// Minutes after which a review that was requested or started, and has not ended, blocks.
    pub stuck_after_minutes: u32,
    /// Repositories of the owner where `required` applies. Empty: every repository. Only with
    /// an explicit `required`.
    pub repos: Vec<String>,
    /// Maintainer logins permitted to clean up bot records. Empty by default.
    pub trusted_actors: Vec<String>,
    /// TOML `[[review.independent.reviewer]]`.
    pub reviewers: Vec<Reviewer>,
}

impl Default for IndependentReview {
    fn default() -> Self {
        Self {
            required: Required::Seen,
            stuck_after_minutes: 30,
            repos: Vec::new(),
            trusted_actors: Vec::new(),
            reviewers: vec![Reviewer {
                login: CODEX_LOGIN.to_owned(),
                kind: ReviewerKind::CodexState,
                request: Some("@codex review".to_owned()),
            }],
        }
    }
}

impl IndependentReview {
    /// What is required in `repo`: `required` where `repos` names the repository or is empty,
    /// else the default, [`Required::Seen`].
    #[must_use]
    pub fn required_in(&self, repo: &str) -> Required {
        let listed =
            self.repos.is_empty() || self.repos.iter().any(|r| r.eq_ignore_ascii_case(repo));
        if listed {
            self.required
        } else {
            Required::Seen
        }
    }
}
