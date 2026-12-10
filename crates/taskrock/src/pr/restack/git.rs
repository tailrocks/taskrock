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
    /// The object format (`sha1`, `sha256`) the private repository must use.
    ObjectFormat,
    /// The committer identity Git itself would use (`git var GIT_COMMITTER_IDENT`).
    Identity,
    /// Every identity key and include directive Git read, with the file that holds it
    /// (`identity::check` judges where they come from).
    IdentityConfig,
}

impl Query {
    /// Whether exit status 1 with no output is an answer: `git config --get-regexp` exits 1 when
    /// nothing matches, and every other failure of it is an error.
    #[must_use]
    pub fn none_is_an_answer(self) -> bool {
        matches!(self, Self::IdentityConfig)
    }

    /// The Git arguments of the query, after `--git-dir` and `--work-tree`.
    #[must_use]
    pub fn args(self) -> &'static [&'static str] {
        match self {
            Self::Version => &["version"],
            Self::ObjectFormat => &["rev-parse", "--show-object-format"],
            Self::Identity => &["var", "GIT_COMMITTER_IDENT"],
            Self::IdentityConfig => &[
                "config",
                "--show-origin",
                "-z",
                "--get-regexp",
                "^(committer|user)\\.(name|email)$|^include(if\\..*)?\\.path$",
            ],
        }
    }
}

/// A GitHub token, as `gh auth token` printed it: one word of `[A-Za-z0-9_.-]`. An installation
/// token (`ghs_<app id>_<JWT>`) holds the dots and dashes of its JWT.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl std::fmt::Debug for Token {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Token(***)")
    }
}

impl Token {
    /// The token in `text`, without its final newline.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when `text` is empty or holds anything but `[A-Za-z0-9_.-]`, so no
    /// space, line break or other character that could end a header gets through.
    pub fn parse(text: &str) -> Result<Self, String> {
        let token = text.strip_suffix('\n').unwrap_or(text);
        let allowed = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-');
        if !token.is_empty() && token.chars().all(allowed) {
            Ok(Self(token.to_owned()))
        } else {
            Err("gh auth token printed no token: run gh auth login".to_owned())
        }
    }

    /// The `Authorization` header GitHub accepts for a token over HTTPS.
    #[must_use]
    pub fn header(&self) -> String {
        format!(
            "Authorization: Basic {}",
            base64(&format!("x-access-token:{}", self.0))
        )
    }
}

/// Standard base64 with padding.
pub(super) fn base64(text: &str) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in text.as_bytes().chunks(3) {
        let bytes = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = u32::from(bytes[0]) << 16 | u32::from(bytes[1]) << 8 | u32::from(bytes[2]);
        for (index, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            let letter = ALPHABET[(n >> shift & 63) as usize];
            out.push(if index <= chunk.len() {
                char::from(letter)
            } else {
                '='
            });
        }
    }
    out
}

/// The one remote a restack talks to, and the token it sends there, scoped to that URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Remote {
    pub url: String,
    token: Token,
}

impl Remote {
    #[must_use]
    pub fn new(url: String, token: Token) -> Self {
        Self { url, token }
    }

    /// The same token for another URL: tests send a network command to a local server.
    #[cfg(test)]
    #[must_use]
    pub fn with_url(&self, url: &str) -> Self {
        Self::new(url.to_owned(), self.token.clone())
    }

    /// The settings of a network command: the token header for this URL only, no redirect, no
    /// `for-each-ref` in the operator's repository to list the borrowed objects' refs (Git runs
    /// its own shell builtin `exit 0` instead, which reads no config), and no background
    /// maintenance in the private repository.
    #[must_use]
    pub fn settings(&self) -> [(String, String); 4] {
        let pair = |key: &str, value: &str| (key.to_owned(), value.to_owned());
        [
            (
                format!("http.{}.extraHeader", self.url),
                self.token.header(),
            ),
            pair("http.followRedirects", "false"),
            pair("core.alternateRefsCommand", "exit 0"),
            pair("maintenance.auto", "false"),
        ]
    }

    /// `text` with the token, its header and its base64 replaced, for an error message.
    #[must_use]
    pub fn redact(&self, text: &str) -> String {
        let header = self.token.header();
        let encoded = header.trim_start_matches("Authorization: Basic ");
        [header.as_str(), encoded, self.token.0.as_str()]
            .iter()
            .fold(text.to_owned(), |text, secret| {
                text.replace(secret, "[redacted]")
            })
    }
}

/// Where a command that is not a [`Query`] runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place<'a> {
    /// The private repository's work tree: no operator config, no attributes from any tree.
    Private,
    /// `fetch` and `push` on the private repository, to `remote` and with its token only.
    Network(&'a Remote),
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
    fn run(&self, place: Place<'_>, args: &[&str]) -> Result<Output, String>;
}
