//! The operator settings a network command (`fetch`, push) may use.
//!
//! A network command runs with an empty global and system config. Only the settings below are
//! passed on, each as a `-c` value, and only after they are checked: a program must be a plain
//! command that resolves outside the work tree, and a URL must use an allowed scheme. Every
//! other operator setting is dropped, so a program-bearing key the list misses has no effect.
//! The repository's own `.git/config` and `config.worktree` are operator-owned and still read
//! by Git; the repository-local guard refuses any include of them that reaches the work tree.

use std::path::Path;

use super::{
    config_guard::Setting,
    program_path::{Context, canonical, credential_helper, is_inside, plain_program},
};

/// What a setting needs before it is passed on.
enum Rule {
    Program,
    CredentialHelper,
    Variant,
    ProxyUrl,
    CaFile,
    RemoteUrls,
    Plain,
}

fn rule(key: &str) -> Option<Rule> {
    let last = key.rsplit('.').next().unwrap_or_default();
    match key {
        "core.sshcommand" => Some(Rule::Program),
        "ssh.variant" => Some(Rule::Variant),
        "http.proxy" => Some(Rule::ProxyUrl),
        "http.sslcainfo" => Some(Rule::CaFile),
        "user.name" | "user.email" => Some(Rule::Plain),
        _ if key.starts_with("credential.") && last == "helper" => Some(Rule::CredentialHelper),
        _ if key.starts_with("url.") && matches!(last, "insteadof" | "pushinsteadof") => {
            Some(Rule::RemoteUrls)
        }
        _ => None,
    }
}

/// A URL a remote may be rewritten to or from: `https`, `http`, `ssh` or scp form `host:path`.
fn remote_url_ok(url: &str) -> bool {
    if url.contains("::") {
        return false;
    }
    if let Some((scheme, rest)) = url.split_once("://") {
        return matches!(scheme, "https" | "http" | "ssh") && !rest.is_empty();
    }
    url.split_once(':')
        .is_some_and(|(host, _)| !host.is_empty() && !host.contains('/') && host != "file")
}

fn check(setting: &Setting, rule: &Rule, context: &Context<'_>) -> Result<String, String> {
    let value = setting.value.as_str();
    match rule {
        Rule::Program => plain_program(value, "", false, context),
        Rule::CredentialHelper => credential_helper(value, context),
        Rule::Variant => ["auto", "simple", "ssh", "putty", "plink", "tortoiseplink"]
            .contains(&value)
            .then(|| value.to_owned())
            .ok_or_else(|| format!("{value:?} is not an ssh variant")),
        Rule::ProxyUrl => (value.is_empty()
            || value.split_once("://").is_some_and(|(scheme, _)| {
                ["http", "https", "socks4", "socks4a", "socks5", "socks5h"].contains(&scheme)
            }))
        .then(|| value.to_owned())
        .ok_or_else(|| format!("{value:?} is not a proxy URL with an allowed scheme")),
        Rule::CaFile => {
            let path = Path::new(value);
            (path.is_absolute() && !is_inside(path, context.root))
                .then(|| value.to_owned())
                .ok_or_else(|| format!("{value:?} is not an absolute path outside the work tree"))
        }
        Rule::RemoteUrls => {
            let base = setting
                .key
                .strip_prefix("url.")
                .and_then(|rest| rest.rsplit_once('.'))
                .map_or("", |(base, _)| base);
            (remote_url_ok(base) && remote_url_ok(value))
                .then(|| value.to_owned())
                .ok_or_else(|| {
                    format!("{base:?} to {value:?} must use https, http, ssh or scp form")
                })
        }
        Rule::Plain => Ok(value.to_owned()),
    }
}

/// The `-c key=value` pairs to pass on, or the refusal for the first allowlisted setting that
/// fails its check or is read from a file inside the work tree.
pub(super) fn forward(settings: &[Setting], context: &Context<'_>) -> Result<Vec<String>, String> {
    let git_dir = canonical(context.root).join(".git");
    let mut forwarded = Vec::new();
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
                context.root.join(file)
            };
            if is_inside(&file, context.root) && !canonical(&file).starts_with(&git_dir) {
                return Err(refuse(format!(
                    "it is read from {}, inside the work tree",
                    file.display()
                )));
            }
        }
        let value = check(setting, &rule, context).map_err(refuse)?;
        forwarded.push(format!("{}={value}", setting.key));
    }
    Ok(forwarded)
}
