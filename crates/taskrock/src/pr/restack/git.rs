//! The seam between the restack and Git: the read-only queries of the operator's repository, and
//! the two places where every other command runs.

#[derive(Debug, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub text: String,
}

/// The only commands that run in the operator's repository. Each one only reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Query {
    /// `git version`, for the minimum-version gate.
    Version,
    /// The absolute common Git directory, whose objects the private repository borrows.
    CommonDir,
    /// The object format (`sha1`, `sha256`) the private repository must use.
    ObjectFormat,
    /// The operator's config with the origin of each value, for the forwarded settings.
    ConfigList,
    /// The fetch URL of `origin`, already rewritten by the operator's `url.*` settings.
    RemoteUrl,
    /// Every push URL of `origin`.
    PushUrls,
}

impl Query {
    /// The Git arguments of the query, after `-C <work tree>`.
    #[must_use]
    pub fn args(self) -> &'static [&'static str] {
        match self {
            Self::Version => &["version"],
            Self::CommonDir => &["rev-parse", "--path-format=absolute", "--git-common-dir"],
            Self::ObjectFormat => &["rev-parse", "--show-object-format"],
            Self::ConfigList => &["config", "--show-origin", "--null", "--list"],
            Self::RemoteUrl => &["remote", "get-url", "origin"],
            Self::PushUrls => &["remote", "get-url", "--push", "--all", "origin"],
        }
    }
}

/// Where a command that is not a [`Query`] runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    /// The private repository's work tree: no operator config, no attributes from any tree.
    Private,
    /// `fetch` and `push` on the private repository, with only the forwarded operator settings.
    Network,
}

pub trait Git {
    /// Run one read-only query in the operator's repository.
    ///
    /// # Errors
    ///
    /// Returns the refusal text, or the error when the process cannot be started.
    fn query(&self, query: Query) -> Result<Output, String>;

    /// Run one Git command in `place` and capture its status and standard output.
    ///
    /// # Errors
    ///
    /// Returns the refusal text, or the error when the process cannot be started.
    fn run(&self, place: Place, args: &[&str]) -> Result<Output, String>;
}
