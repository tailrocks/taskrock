//! The committer identity restack pushes as, and the proof that it is the operator's.
//!
//! Git answers `git var GIT_COMMITTER_IDENT`, and the answer is the identity: restack does not
//! re-derive Git's trimming, precedence or handling of empty values, which differ between Git
//! releases. What it proves is where the answer can come from. The `IdentityConfig` query lists
//! every `committer.*`, `user.*` and `include*.path` entry Git read, with the file that holds
//! it, and [`check`] refuses unless every one of those files is one the operator controls
//! (`Roots::may_set_identity`): a file a pull request can write, or can have included, never
//! contributes. The environment that can set an identity (`GIT_COMMITTER_NAME`,
//! `GIT_COMMITTER_EMAIL`, `EMAIL`) is the operator's own and is let through by the allowlist.
//!
//! `RealGit::identity` also refuses when the query fails (exit status 1 with no output means
//! "no entry" and is an answer, `Query::none_is_an_answer`), and when the identity is not UTF-8
//! or has no name or no email ([`Ident::parse`]).

use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

/// A committer name and email.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Ident {
    name: String,
    email: String,
}

impl Ident {
    /// The identity in `Name <email> <time> <zone>`, as `git var GIT_COMMITTER_IDENT` prints it.
    pub(super) fn parse(text: &str) -> Option<Self> {
        let line = text.strip_suffix('\n').unwrap_or(text);
        let (head, _zone) = line.rsplit_once(' ')?;
        let (head, _time) = head.rsplit_once(' ')?;
        let (name, rest) = head.rsplit_once('<')?;
        let email = rest.strip_suffix('>')?;
        let name = name.strip_suffix(' ').unwrap_or(name);
        (!name.is_empty() && !email.is_empty() && !line.contains('\n')).then(|| Self {
            name: name.to_owned(),
            email: email.to_owned(),
        })
    }

    /// The settings that give a private command this identity.
    pub(super) fn settings(&self) -> [(String, String); 2] {
        [
            ("user.name".to_owned(), self.name.clone()),
            ("user.email".to_owned(), self.email.clone()),
        ]
    }
}

/// Check the `config --show-origin -z` records in `config`: each is `<origin>\0<key>\n<value>\0`,
/// and the origin is a path, so it is read as bytes.
///
/// # Errors
///
/// Returns the refusal text, naming the origin, when a record's origin is not a file the
/// operator controls (`trusted`), or is not a file at all.
pub(super) fn check(config: &[u8], trusted: impl Fn(&Path) -> bool) -> Result<(), String> {
    let mut parts = config.split(|&byte| byte == 0);
    while let (Some(origin), Some(_entry)) = (parts.next(), parts.next()) {
        let file = origin.strip_prefix(b"file:").map(path);
        if !file.as_deref().is_some_and(&trusted) {
            return Err(format!(
                "{} sets the committer identity or includes a file that does, from inside the \
                 work tree or from no file; restack refuses it",
                String::from_utf8_lossy(origin.strip_prefix(b"file:").unwrap_or(origin))
            ));
        }
    }
    Ok(())
}

/// The path whose bytes are `bytes`.
fn path(bytes: &[u8]) -> PathBuf {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        PathBuf::from(OsString::from_vec(bytes.to_vec()))
    }
    #[cfg(not(unix))]
    {
        PathBuf::from(OsString::from(String::from_utf8_lossy(bytes).into_owned()))
    }
}
