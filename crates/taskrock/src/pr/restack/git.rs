//! The seam between the restack and Git: the read-only queries of the operator's repository, and
//! the two places where every other command runs.

#[derive(Debug, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub text: String,
}

/// The only commands that run in the operator's repository. Each one only reads, and none reads
/// a file that the operator's config includes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Query {
    /// `git version`, for the minimum-version gate.
    Version,
    /// The absolute common Git directory, whose objects the private repository borrows.
    CommonDir,
    /// The object format (`sha1`, `sha256`) the private repository must use.
    ObjectFormat,
    /// The committer name of the operator's own config files.
    UserName,
    /// The committer email of the operator's own config files.
    UserEmail,
}

impl Query {
    /// The Git arguments of the query, after `-C <work tree>`.
    #[must_use]
    pub fn args(self) -> &'static [&'static str] {
        match self {
            Self::Version => &["version"],
            Self::CommonDir => &["rev-parse", "--path-format=absolute", "--git-common-dir"],
            Self::ObjectFormat => &["rev-parse", "--show-object-format"],
            Self::UserName => &["config", "--no-includes", "--get", "user.name"],
            Self::UserEmail => &["config", "--no-includes", "--get", "user.email"],
        }
    }
}

/// A GitHub token, as `gh auth token` printed it: one word of `[A-Za-z0-9_]`.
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
    /// Returns the refusal text when `text` is empty or holds anything but `[A-Za-z0-9_]`.
    pub fn parse(text: &str) -> Result<Self, String> {
        let token = text.strip_suffix('\n').unwrap_or(text);
        if !token.is_empty() && token.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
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
fn base64(text: &str) -> String {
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

    /// The same token for another URL.
    #[must_use]
    pub fn with_url(&self, url: &str) -> Self {
        Self::new(url.to_owned(), self.token.clone())
    }

    /// The settings of a network command: the token header for this URL only, and no redirect.
    #[must_use]
    pub fn settings(&self) -> [(String, String); 2] {
        [
            (
                format!("http.{}.extraHeader", self.url),
                self.token.header(),
            ),
            ("http.followRedirects".to_owned(), "false".to_owned()),
        ]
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

#[cfg(test)]
mod tests {
    use super::{Token, base64};

    #[test]
    fn base64_matches_the_standard_alphabet_and_padding() {
        assert_eq!(base64(""), "");
        assert_eq!(base64("f"), "Zg==");
        assert_eq!(base64("fo"), "Zm8=");
        assert_eq!(base64("foo"), "Zm9v");
        assert_eq!(
            base64("x-access-token:gho_restack0test0token"),
            "eC1hY2Nlc3MtdG9rZW46Z2hvX3Jlc3RhY2swdGVzdDB0b2tlbg=="
        );
    }

    #[test]
    fn a_token_is_one_word() {
        assert!(Token::parse("gho_abc\n").is_ok());
        for bad in ["", "\n", "a b", "a\nb", "a-b", "tok\n\n"] {
            assert!(Token::parse(bad).is_err(), "{bad:?}");
        }
    }
}
