//! The operator settings that reach `fetch`, `push` and the rebase.
//!
//! A network command runs on the private repository with no system or global config. Only the
//! keys below are passed on, each as a `GIT_CONFIG_KEY_<n>`/`GIT_CONFIG_VALUE_<n>` pair after
//! its check, so a key and its value never run together and no value shows in a command line.
//! A key whose subsection holds `=` or a newline is refused, and a bare boolean key is passed
//! as `true`, as Git reads it. Every other operator setting is dropped, so `remote.*`, `url.*`, `hook.*`, `gpg.*`, `core.hooksPath` and any key
//! this list misses have no effect. A listed key read from a file inside a work tree (outside
//! every Git directory) is refused, whatever its value. `user.name` and `user.email` are the committer
//! identity of the rebase.

use std::path::Path;

use super::{
    program_path::{Context, check_command, check_file, inside_any},
    untrusted::Roots,
};

/// One setting of a Git config listing: where it was read, its name and its value.
pub(super) struct Setting {
    pub(super) origin: String,
    /// Lowercased by Git, except for the middle (subsection) part.
    pub(super) key: String,
    /// `None` for a bare key (`[http] sslVerify`), which Git reads as true.
    pub(super) value: Option<String>,
}

/// Parse `git config --show-origin --null --list` output.
pub(super) fn parse_listing(bytes: &[u8]) -> Vec<Setting> {
    let mut parts = bytes.split(|byte| *byte == 0);
    let mut settings = Vec::new();
    while let (Some(origin), Some(entry)) = (parts.next(), parts.next()) {
        let entry = String::from_utf8_lossy(entry);
        let (key, value) = match entry.split_once('\n') {
            Some((key, value)) => (key, Some(value.to_owned())),
            None => (&*entry, None),
        };
        settings.push(Setting {
            origin: String::from_utf8_lossy(origin).into_owned(),
            key: key.to_owned(),
            value,
        });
    }
    settings
}

/// A config key and its value, passed through `GIT_CONFIG_*`.
pub(super) type Pair = (String, String);

/// The checked settings: those of network commands, and the committer identity.
#[derive(Debug, Default)]
pub(super) struct Forwarded {
    pub(super) network: Vec<Pair>,
    pub(super) identity: Vec<Pair>,
}

/// What a setting needs before it is passed on.
enum Rule {
    Command,
    CredentialHelper,
    Variant,
    ProxyUrl,
    File,
    Plain,
    Identity,
}

fn rule(key: &str) -> Option<Rule> {
    let first = key.split('.').next().unwrap_or_default();
    let last = key.rsplit('.').next().unwrap_or_default();
    match (first, last) {
        _ if key == "core.sshcommand" => Some(Rule::Command),
        _ if key == "ssh.variant" => Some(Rule::Variant),
        _ if key == "user.name" || key == "user.email" => Some(Rule::Identity),
        ("credential", "helper") => Some(Rule::CredentialHelper),
        ("credential", "username") | ("http", "sslverify") => Some(Rule::Plain),
        ("http", "proxy") => Some(Rule::ProxyUrl),
        ("http", "sslcainfo" | "sslcapath" | "sslcert" | "sslkey") => Some(Rule::File),
        _ => None,
    }
}

fn check(value: &str, rule: &Rule, context: &Context<'_>) -> Result<(), String> {
    match rule {
        Rule::Command => check_command(value, false, "", context),
        Rule::CredentialHelper if value.is_empty() => Ok(()),
        Rule::CredentialHelper => check_command(value, true, "git-credential-", context),
        Rule::Variant => ["auto", "simple", "ssh", "putty", "plink", "tortoiseplink"]
            .contains(&value)
            .then_some(())
            .ok_or_else(|| format!("{value:?} is not an ssh variant")),
        Rule::ProxyUrl => (value.is_empty()
            || value.split_once("://").is_some_and(|(scheme, _)| {
                ["http", "https", "socks4", "socks4a", "socks5", "socks5h"].contains(&scheme)
            }))
        .then_some(())
        .ok_or_else(|| "the value is not a proxy URL with an allowed scheme".to_owned()),
        Rule::File => check_file(value, context),
        Rule::Plain | Rule::Identity => Ok(()),
    }
}

/// Whether the subsection of `key` (between its first and last dot) holds `=` or a newline.
fn odd_subsection(key: &str) -> bool {
    match (key.find('.'), key.rfind('.')) {
        (Some(first), Some(last)) if first < last => key[first + 1..last].contains(['=', '\n']),
        _ => false,
    }
}

/// The settings to pass on, or the refusal for the first listed setting that fails its check
/// or is read from a file inside a work tree of `roots`. A relative origin is read from the top
/// of the work tree, where Git reads it.
pub(super) fn forward(
    settings: &[Setting],
    context: &Context<'_>,
    roots: &Roots,
) -> Result<Forwarded, String> {
    let base = roots.top().ok_or("Git found no work tree")?;
    let mut forwarded = Forwarded::default();
    for setting in settings {
        let refuse =
            |why: String| format!("{} ({}) is refused: {why}", setting.key, setting.origin);
        let Some(rule) = rule(&setting.key) else {
            continue;
        };
        if odd_subsection(&setting.key) {
            return Err(refuse(
                "its subsection holds '=' or a newline, which no forwarded key may".to_owned(),
            ));
        }
        if let Some(file) = setting.origin.strip_prefix("file:") {
            let file = Path::new(file);
            let file = base.join(file);
            if inside_any(&file, roots.trees()) && !inside_any(&file, roots.git_dirs()) {
                return Err(refuse(format!(
                    "it is read from {}, inside the work tree",
                    file.display()
                )));
            }
        }
        let value = setting.value.as_deref().unwrap_or("true");
        check(value, &rule, context).map_err(refuse)?;
        let pair = (setting.key.clone(), value.to_owned());
        match rule {
            Rule::Identity => forwarded.identity.push(pair),
            _ => forwarded.network.push(pair),
        }
    }
    Ok(forwarded)
}
