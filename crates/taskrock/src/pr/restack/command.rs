//! The one place that starts Git processes for a restack.
//!
//! Three kinds of command, each built here and nowhere else:
//! - content commands read or rewrite the pull request's tree. They see no operator config,
//!   no program-bearing environment and never sign, so a file the pull request tracks cannot
//!   be named as a program they run;
//! - network commands (`fetch`, `push`) keep the operator's environment and config, which hold
//!   the operator's credentials, but run with no work tree from an empty directory;
//! - operator commands only read settings, such as the committer identity.

use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::Command,
};

use crate::scratch::Scratch;

use super::{
    Git, Output,
    config_guard::{names_a_program, parse_listing},
};

/// Variables that name a program or inject config. Content commands never see them.
const SCRUBBED: [&str; 14] = [
    "GIT_SSH",
    "GIT_SSH_COMMAND",
    "GIT_ASKPASS",
    "SSH_ASKPASS",
    "GIT_PROXY_COMMAND",
    "GIT_EXTERNAL_DIFF",
    "GIT_PAGER",
    "GIT_EDITOR",
    "GIT_SEQUENCE_EDITOR",
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM",
    "GIT_CONFIG_NOSYSTEM",
];

/// Variables that carry a program in the operator environment, checked for network commands.
const PROGRAM_VARIABLES: [&str; 5] = [
    "GIT_SSH_COMMAND",
    "GIT_SSH",
    "GIT_ASKPASS",
    "SSH_ASKPASS",
    "GIT_PROXY_COMMAND",
];

/// Starts the real `git` with an explicit operator environment.
#[derive(Debug)]
pub struct RealGit {
    env: Vec<(OsString, OsString)>,
    /// The work tree the process runs in: the nearest ancestor of its cwd that holds `.git`.
    root: Option<PathBuf>,
}

impl RealGit {
    /// The environment of this process, as the CLI runs it.
    #[must_use]
    pub fn inherited() -> Self {
        let root = std::env::current_dir()
            .ok()
            .and_then(|cwd| work_tree_of(&cwd));
        Self::with_env(std::env::vars_os().collect(), root)
    }

    /// An explicit, complete operator environment and the work tree it runs in.
    #[must_use]
    pub fn with_env(env: Vec<(OsString, OsString)>, root: Option<PathBuf>) -> Self {
        Self { env, root }
    }

    /// The work tree this spawner guards, when it was found.
    #[must_use]
    pub fn root(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    fn operator(&self, args: &[OsString]) -> Command {
        let mut command = Command::new("git");
        command
            .env_clear()
            .envs(self.env.iter().cloned())
            .args(args);
        command
    }

    fn content(&self, args: &[OsString]) -> Command {
        let mut command = Command::new("git");
        command
            .env_clear()
            .envs(self.env.iter().filter(|(name, _)| !scrubbed(name)).cloned());
        command
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "commit.gpgSign=false"])
            .args(args);
        command
    }

    fn variable(&self, name: &str) -> Option<&OsStr> {
        self.env
            .iter()
            .find(|(have, _)| have == name)
            .map(|(_, value)| value.as_os_str())
    }
}

fn scrubbed(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    SCRUBBED.contains(&name.as_ref())
        || name.starts_with("GIT_CONFIG_KEY_")
        || name.starts_with("GIT_CONFIG_VALUE_")
}

fn finish(mut command: Command) -> Result<Output, String> {
    let result = command.output().map_err(|error| error.to_string())?;
    Ok(Output {
        success: result.status.success(),
        text: String::from_utf8_lossy(&result.stdout).into_owned(),
    })
}

/// The canonical nearest ancestor of `start` that holds `.git` (a file or a directory). Runs no program.
fn work_tree_of(start: &Path) -> Option<PathBuf> {
    let start = start.canonicalize().ok()?;
    start
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .map(Path::to_path_buf)
}

/// Whether `value`, split into words, names a file at or below `root`.
fn points_into(value: &str, root: &Path) -> bool {
    let canonical = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    value
        .split(|c: char| c.is_whitespace() || "'\"`;&|()<>{}=$,".contains(c))
        .filter(|word| word.starts_with('/'))
        .any(|word| {
            let word = Path::new(word);
            let resolved = word.canonicalize().unwrap_or_else(|_| word.to_path_buf());
            word.starts_with(root)
                || resolved.starts_with(&canonical)
                || word.starts_with(&canonical)
        })
}

impl Git for RealGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        finish(self.content(args))
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.content(args)
            .output()
            .map(|result| (result.status.success(), result.stdout))
            .map_err(|error| error.to_string())
    }

    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        finish(self.operator(args))
    }

    /// Run from a fresh empty directory with no work tree, so a relative program in the
    /// operator's config resolves to nothing instead of to a file of the pull request.
    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let empty = Scratch::new("restack-network").map_err(|error| error.to_string())?;
        let mut command = self.operator(&[]);
        command
            .current_dir(empty.path())
            .arg(format!("--git-dir={}", git_dir.display()))
            .args(args);
        finish(command)
    }

    /// Refuse when an operator program variable, or a program in the operator's config,
    /// points into the work tree `root`.
    fn check_network(&self, root: &Path) -> Result<(), String> {
        for name in PROGRAM_VARIABLES {
            if let Some(value) = self.variable(name)
                && points_into(&value.to_string_lossy(), root)
            {
                return Err(format!(
                    "{name} runs a program inside the work tree {}",
                    root.display()
                ));
            }
        }
        let listing = finish(self.operator(&[
            "-C".into(),
            root.into(),
            "config".into(),
            "--show-origin".into(),
            "--null".into(),
            "--list".into(),
        ]))?;
        if !listing.success {
            return Err("cannot read the operator config".to_owned());
        }
        let program_at = parse_listing(listing.text.as_bytes())
            .into_iter()
            .find(|setting| {
                names_a_program(&setting.key)
                    && !setting.key.starts_with("include")
                    && !matches!(setting.key.as_str(), "core.hookspath" | "core.fsmonitor")
                    && points_into(&setting.value, root)
            });
        match program_at {
            Some(setting) => Err(format!(
                "{} ({}) runs a program inside the work tree {}",
                setting.key,
                setting.origin,
                root.display()
            )),
            None => Ok(()),
        }
    }
}
