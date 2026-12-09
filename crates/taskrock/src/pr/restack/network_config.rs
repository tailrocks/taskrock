//! The operator settings that reach `fetch`, `push` and the rebase.
//!
//! A network command runs on the private repository with no system or global config. Only the
//! keys below are passed on, each as a `-c` value, after its check; every other operator
//! setting is dropped, so `remote.*`, `url.*`, `hook.*`, `gpg.*`, `core.hooksPath` and any key
//! this list misses have no effect. A listed key read from a file inside the work tree (outside
//! its `.git`) is refused, whatever its value. `user.name` and `user.email` are the committer
//! identity of the rebase.

use std::path::Path;

use super::program_path::{Context, canonical, check_command, check_file, is_inside};

/// One setting of a Git config listing: where it was read, its name and its value.
pub(super) struct Setting {
    pub(super) origin: String,
    /// Lowercased by Git, except for the middle (subsection) part.
    pub(super) key: String,
    pub(super) value: String,
}

/// Parse `git config --show-origin --null --list` output.
pub(super) fn parse_listing(bytes: &[u8]) -> Vec<Setting> {
    let mut parts = bytes.split(|byte| *byte == 0);
    let mut settings = Vec::new();
    while let (Some(origin), Some(entry)) = (parts.next(), parts.next()) {
        let entry = String::from_utf8_lossy(entry);
        let (key, value) = entry.split_once('\n').unwrap_or((&entry, ""));
        settings.push(Setting {
            origin: String::from_utf8_lossy(origin).into_owned(),
            key: key.to_owned(),
            value: value.to_owned(),
        });
    }
    settings
}

/// The checked settings: `-c` values for network commands, and the committer identity.
#[derive(Debug, Default)]
pub(super) struct Forwarded {
    pub(super) network: Vec<String>,
    pub(super) identity: Vec<String>,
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
        .ok_or_else(|| format!("{value:?} is not a proxy URL with an allowed scheme")),
        Rule::File => check_file(value, context),
        Rule::Plain | Rule::Identity => Ok(()),
    }
}

/// The settings to pass on, or the refusal for the first listed setting that fails its check
/// or is read from a file inside the work tree. `context.roots[0]` is the work tree.
pub(super) fn forward(settings: &[Setting], context: &Context<'_>) -> Result<Forwarded, String> {
    let root = context.roots.first().ok_or("no work tree")?;
    let git_dir = canonical(root).join(".git");
    let mut forwarded = Forwarded::default();
    for setting in settings {
        let Some(rule) = rule(&setting.key) else {
            continue;
        };
        let refuse =
            |why: String| format!("{} ({}) is refused: {why}", setting.key, setting.origin);
        if let Some(file) = setting.origin.strip_prefix("file:") {
            let file = Path::new(file);
            let file = if file.is_absolute() {
                file.to_path_buf()
            } else {
                root.join(file)
            };
            if is_inside(&file, root) && !canonical(&file).starts_with(&git_dir) {
                return Err(refuse(format!(
                    "it is read from {}, inside the work tree",
                    file.display()
                )));
            }
        }
        check(&setting.value, &rule, context).map_err(refuse)?;
        let pair = format!("{}={}", setting.key, setting.value);
        match rule {
            Rule::Identity => forwarded.identity.push(pair),
            _ => forwarded.network.push(pair),
        }
    }
    Ok(forwarded)
}
