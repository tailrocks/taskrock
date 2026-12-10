//! The errors of taskrock.

use thiserror::Error;

/// The errors of taskrock.
#[derive(Debug, Error)]
pub enum Error {
    /// The `gh` command failed. `stdout` is what it printed before it failed: a GraphQL
    /// `errors` answer is on standard output.
    #[error("gh {args} failed: {stderr}")]
    Gh {
        args: String,
        stderr: String,
        stdout: String,
    },
    /// GitHub answered a GraphQL call with an `errors` array. Nothing failed on the way.
    #[error("GitHub GraphQL error: {message}")]
    GraphQl { message: String },
    /// GitHub's request budget is exhausted until `reset`.
    #[error("GitHub {resource} rate limit exceeded; {reset}")]
    RateLimit { resource: String, reset: Reset },
    /// GitHub sent output that is not JSON.
    #[error("GitHub sent JSON that taskrock cannot read: {0}")]
    Json(String),
    /// A link taskrock does not understand.
    #[error("not a link taskrock understands: {0}")]
    Link(String),
    /// A project that does not have what taskrock needs.
    #[error("{0}")]
    Project(String),
    /// The issue cannot be taken.
    #[error("{0}")]
    Refused(String),
    /// A draft file taskrock cannot read.
    #[error("{file}: {message}")]
    Draft { file: String, message: String },
    /// A draft that breaks the check rules.
    #[error("{0} problems in the draft")]
    Check(usize),
    /// A config file taskrock cannot read or find.
    #[error("{0}")]
    Config(String),
    /// GitHub refuses to create an issue.
    #[error("{0}")]
    Apply(String),
    /// GitHub answered a `resolveReviewThread` without saying the thread is resolved.
    #[error("GitHub did not resolve the thread {0}")]
    NotResolved(String),
    /// A command that is planned and not built yet.
    #[error("taskrock {0} is not built yet")]
    NotBuilt(&'static str),
}

/// When a rate-limited request may be repeated.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reset {
    /// The budget window ends at this absolute UTC time.
    At(String),
    /// GitHub's `retry-after` header: this many seconds after the answer.
    RetryAfter(u64),
    /// GitHub did not say.
    Unknown,
}

impl std::fmt::Display for Reset {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::At(time) => write!(f, "resets at {time}"),
            Self::RetryAfter(seconds) => write!(f, "retry after {seconds} seconds"),
            Self::Unknown => f.write_str("reset time unknown"),
        }
    }
}

impl Error {
    /// The exit code of the error.
    #[must_use]
    pub fn exit_code(&self) -> u8 {
        match self {
            Self::Refused(_) => 3,
            Self::RateLimit { .. } => 4,
            _ => 1,
        }
    }
}
