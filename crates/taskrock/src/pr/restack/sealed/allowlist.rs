//! Which variables a restack keeps, and what each kept value must satisfy.

use std::{
    ffi::{OsStr, OsString},
    path::PathBuf,
};

use super::super::program_path::{Context, Env, check_file};

/// What a kept value must satisfy, beyond not naming the work tree.
#[derive(Debug, Clone, Copy)]
pub(super) enum Kind {
    Plain,
    /// An absolute path outside every root.
    Dir,
    /// A proxy URL with an allowed scheme.
    Proxy,
    /// A locale name, or a path to locale data outside every root.
    Locale,
}

/// The schemes libcurl takes for a proxy.
const PROXY_SCHEMES: [&str; 6] = ["http", "https", "socks4", "socks4a", "socks5", "socks5h"];

/// Variables only `gh` sees: no Git child gets a token or `gh`'s config.
pub(super) const GH_ONLY: [&str; 5] = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_HOST",
    "GH_CONFIG_DIR",
    "XDG_CONFIG_HOME",
];

/// The variables a child may see. `LC_*` names are `Locale` too.
const ALLOWED: [(&str, Kind); 27] = [
    ("PATH", Kind::Plain),
    ("HOME", Kind::Dir),
    ("USER", Kind::Plain),
    ("LOGNAME", Kind::Plain),
    ("LANG", Kind::Locale),
    ("TERM", Kind::Plain),
    ("TMPDIR", Kind::Dir),
    ("GH_TOKEN", Kind::Plain),
    ("GITHUB_TOKEN", Kind::Plain),
    ("GH_HOST", Kind::Plain),
    ("GH_CONFIG_DIR", Kind::Dir),
    ("XDG_CONFIG_HOME", Kind::Dir),
    ("GIT_CONFIG_GLOBAL", Kind::Dir),
    ("GIT_TERMINAL_PROMPT", Kind::Plain),
    ("GIT_AUTHOR_NAME", Kind::Plain),
    ("GIT_AUTHOR_EMAIL", Kind::Plain),
    ("GIT_COMMITTER_NAME", Kind::Plain),
    ("GIT_COMMITTER_EMAIL", Kind::Plain),
    ("EMAIL", Kind::Plain),
    ("GIT_SSL_CAINFO", Kind::Dir),
    ("SSL_CERT_FILE", Kind::Dir),
    ("https_proxy", Kind::Proxy),
    ("HTTPS_PROXY", Kind::Proxy),
    ("ALL_PROXY", Kind::Proxy),
    ("all_proxy", Kind::Proxy),
    ("NO_PROXY", Kind::Plain),
    ("no_proxy", Kind::Plain),
];

/// The kind of the variable `name`, `None` when no child may see it.
pub(super) fn kind(name: &OsStr) -> Option<Kind> {
    let name = name.to_str()?;
    ALLOWED
        .iter()
        .find(|(allowed, _)| *allowed == name)
        .map(|(_, kind)| *kind)
        .or_else(|| (name.starts_with("LC_")).then_some(Kind::Locale))
}

/// Check every kept value (or only `only`) against `all`; the operator's own configuration
/// (`HOME`, `XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL`) only against `own`, so a dotfiles repository
/// around the home directory is no reason to refuse.
pub(super) fn check_values(
    env: &Env,
    all: &[PathBuf],
    own: &[PathBuf],
    only: Option<&str>,
) -> Result<(), String> {
    env.iter()
        .filter(|(name, _)| only.is_none_or(|only| name == only))
        .try_for_each(|(name, value)| {
            let personal = ["HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL"]
                .iter()
                .any(|personal| name == personal);
            let context = Context {
                env,
                roots: if personal { own } else { all },
            };
            check_value(name, value, &context)
        })
}

fn check_value(name: &OsStr, value: &OsString, context: &Context<'_>) -> Result<(), String> {
    let Some(kind) = kind(name) else {
        return Ok(());
    };
    let name = name.to_string_lossy();
    let text = value.to_string_lossy();
    let refuse = |why: String| format!("{name} is refused: {why}");
    match kind {
        Kind::Plain => Ok(()),
        Kind::Locale if !text.contains('/') => Ok(()),
        Kind::Dir | Kind::Locale => check_file(&text, context),
        Kind::Proxy if is_proxy_url(&text) => Ok(()),
        Kind::Proxy => Err("the value is not a proxy URL with an allowed scheme".to_owned()),
    }
    .map_err(refuse)
}

/// `scheme://rest` with an allowed scheme, a non-empty rest and no space or control character.
fn is_proxy_url(text: &str) -> bool {
    text.split_once("://").is_some_and(|(scheme, rest)| {
        PROXY_SCHEMES
            .iter()
            .any(|allowed| scheme.eq_ignore_ascii_case(allowed))
            && !rest.is_empty()
            && !rest.chars().any(|c| c.is_whitespace() || c.is_control())
    })
}
