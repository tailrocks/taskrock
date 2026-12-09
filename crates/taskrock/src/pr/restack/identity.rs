//! The committer identity restack pushes as, and the proof that it is the operator's.
//!
//! Git answers `git var GIT_COMMITTER_IDENT`, and restack does not take the answer on trust.
//! It reads the identity keys and the include directives Git saw (`IdentityConfig`: every
//! `committer.*`, `user.*` and `include*.path` entry with the file that holds it), and
//! [`check`] then requires two things:
//! - every file that holds one is one the operator controls (`Roots::may_set_identity`): a file
//!   a pull request can write, or one it can have included, is refused whatever it says;
//! - the identity Git reports equals the one those entries give, with Git's own precedence
//!   (`GIT_COMMITTER_*`, then `committer.*`, then `user.*`, then `EMAIL`, the last entry of a
//!   key winning). A source this module does not know about makes them differ, and that is a
//!   refusal that names both.
//!
//! `RealGit::identity` also refuses when the `IdentityConfig` query itself fails (exit status 1
//! with no output means "no entry" and is an answer, `Query::none_is_an_answer`).

use std::path::Path;

use super::program_path::{Env, lookup};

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

/// What the entries say, where they say it: `None` is a part they leave to Git's defaults.
#[derive(Debug, Default)]
struct Given<'a> {
    committer_name: Option<&'a str>,
    user_name: Option<&'a str>,
    committer_email: Option<&'a str>,
    user_email: Option<&'a str>,
}

/// Check `effective` against the `config --show-origin -z` entries in `config`.
///
/// # Errors
///
/// Returns the refusal text when a file that is not `trusted` holds an identity key or an
/// include, or when `effective` differs from what the entries and `env` give.
pub(super) fn check(
    effective: &Ident,
    config: &str,
    env: &Env,
    trusted: impl Fn(&Path) -> bool,
) -> Result<(), String> {
    let mut given = Given::default();
    let records: Vec<&str> = config.split('\0').collect();
    for record in records.as_chunks::<2>().0 {
        let [origin, entry] = *record;
        if !origin
            .strip_prefix("file:")
            .is_some_and(|file| trusted(Path::new(file)))
        {
            return Err(format!(
                "{} sets the committer identity or includes a file that does, from inside the \
                 work tree or from no file; restack refuses it",
                origin.trim_start_matches("file:")
            ));
        }
        let (key, value) = entry.split_once('\n').unwrap_or((entry, ""));
        match key {
            "committer.name" => given.committer_name = Some(value),
            "user.name" => given.user_name = Some(value),
            "committer.email" => given.committer_email = Some(value),
            "user.email" => given.user_email = Some(value),
            _ => {}
        }
    }
    let from_env = |name: &str| lookup(env, name).and_then(|value| value.to_str());
    let name = from_env("GIT_COMMITTER_NAME")
        .or(given.committer_name)
        .or(given.user_name)
        .map(without_crud);
    let email = from_env("GIT_COMMITTER_EMAIL")
        .or(given.committer_email)
        .or(given.user_email)
        .or_else(|| from_env("EMAIL"))
        .map(without_crud);
    let same =
        |given: &Option<String>, got: &str| given.as_deref().is_none_or(|given| given == got);
    if same(&name, &effective.name) && same(&email, &effective.email) {
        return Ok(());
    }
    Err(format!(
        "the committer identity Git reports, {} <{}>, differs from the one the operator's own \
         configuration gives, {} <{}>: an include or another config source changed it; restack \
         refuses it",
        effective.name,
        effective.email,
        name.as_deref().unwrap_or(&effective.name),
        email.as_deref().unwrap_or(&effective.email),
    ))
}

/// A name or email as Git prints it: without the leading and trailing characters its `crud()`
/// strips (blanks, controls and `,:;<>"\'`, not `.`), and without `<`, `>` and newlines inside.
fn without_crud(text: &str) -> String {
    let crud = |c: char| c <= ' ' || ",:;<>\"\\'".contains(c);
    text.trim_matches(crud)
        .chars()
        .filter(|c| !matches!(c, '\n' | '<' | '>'))
        .collect()
}
