//! The one place that starts Git processes for a restack.
//!
//! Every command runs `git` by the absolute path the validated `PATH` names, from an empty
//! scratch directory, with the repository named by `-C` or `--git-dir`. Three kinds:
//! - content commands read or rewrite the pull request's tree. They see no operator config,
//!   no program-bearing or config-injecting environment variables and never sign, so a file
//!   the pull request tracks cannot be named as a program they run;
//! - network commands (`fetch`, `push`) keep the operator's environment and config, which hold
//!   the operator's credentials, run with no work tree, and are refused when the operator
//!   points them at a program or config file inside the work tree;
//! - operator commands only read settings, such as the committer identity.

use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::Command,
    sync::OnceLock,
};

use crate::scratch::Scratch;

use super::{
    Git, Output,
    config_guard::{names_a_program, parse_listing},
    program_path::{self, Env, canonical, is_inside, points_into},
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

/// Variables that move Git to other files or helpers. No command ever sees them.
const REDIRECTING: [&str; 5] = [
    "GIT_CONFIG",
    "GIT_EXEC_PATH",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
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
    /// The canonical work tree the process runs in: the nearest ancestor of its cwd that holds
    /// `.git`.
    root: Option<PathBuf>,
    program: OnceLock<Result<PathBuf, String>>,
    empty: OnceLock<Result<Scratch, String>>,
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
        let root = root.map(|root| canonical(&root));
        Self {
            env,
            root,
            program: OnceLock::new(),
            empty: OnceLock::new(),
        }
    }

    /// The work tree this spawner guards, when it was found.
    #[must_use]
    pub fn root(&self) -> Option<&Path> {
        self.root.as_deref()
    }

    /// `git` from a validated `PATH`, started from the empty directory, with `keep` deciding
    /// which operator variables the command sees.
    fn command(&self, keep: impl Fn(&OsStr) -> bool) -> Result<Command, String> {
        let program = self
            .program
            .get_or_init(|| {
                program_path::refuse_path(&self.env, self.root.as_deref())?;
                program_path::resolve_git(&self.env)
            })
            .clone()?;
        let empty = self
            .empty
            .get_or_init(|| Scratch::new("restack-spawn").map_err(|error| error.to_string()))
            .as_ref()
            .map_err(Clone::clone)?;
        let mut command = Command::new(program);
        command
            .env_clear()
            .envs(
                self.env
                    .iter()
                    .filter(|(name, _)| !redirecting(name) && keep(name))
                    .cloned(),
            )
            .current_dir(empty.path());
        Ok(command)
    }

    fn operator(&self, args: &[OsString]) -> Result<Command, String> {
        let mut command = self.command(|_| true)?;
        command.args(args);
        Ok(command)
    }

    fn content(&self, args: &[OsString]) -> Result<Command, String> {
        let mut command = self.command(|name| !scrubbed(name))?;
        command
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "commit.gpgSign=false"]);
        if let Some(root) = &self.root {
            command.arg("-C").arg(root);
        }
        command.args(args);
        Ok(command)
    }

    fn variable(&self, name: &str) -> Option<&OsStr> {
        program_path::lookup(&self.env, name)
    }
}

/// The canonical nearest ancestor of `start` that holds `.git` (a file or a directory).
/// Runs no program.
fn work_tree_of(start: &Path) -> Option<PathBuf> {
    let start = start.canonicalize().ok()?;
    start
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .map(Path::to_path_buf)
}

fn redirecting(name: &OsStr) -> bool {
    REDIRECTING.contains(&name.to_string_lossy().as_ref())
}

fn scrubbed(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    SCRUBBED.contains(&name.as_ref())
        || name.starts_with("GIT_CONFIG_KEY_")
        || name.starts_with("GIT_CONFIG_VALUE_")
}

fn finish(command: Result<Command, String>) -> Result<Output, String> {
    let result = command?.output().map_err(|error| error.to_string())?;
    Ok(Output {
        success: result.status.success(),
        text: String::from_utf8_lossy(&result.stdout).into_owned(),
    })
}

/// The file a config origin (`file:<path>`) names. A relative path is relative to `root`.
fn origin_file(origin: &str, root: &Path) -> Option<PathBuf> {
    let path = Path::new(origin.strip_prefix("file:")?);
    Some(if path.is_absolute() {
        path.to_path_buf()
    } else {
        root.join(path)
    })
}

/// Why `setting` makes a network command run something inside `root`, if it does.
fn tree_program(setting: &super::config_guard::Setting, root: &Path, env: &Env) -> Option<String> {
    let git_dir = canonical(root).join(".git");
    let origin = origin_file(&setting.origin, root);
    if let Some(file) = &origin
        && is_inside(file, root)
        && !canonical(file).starts_with(&git_dir)
    {
        return Some(format!("it is read from {}", file.display()));
    }
    let key = setting.key.as_str();
    if key == "include.path"
        || (key.starts_with("includeif.") && key.rsplit('.').next() == Some("path"))
    {
        let target = origin.as_deref().and_then(Path::parent).map_or_else(
            || PathBuf::from(&setting.value),
            |dir| dir.join(&setting.value),
        );
        if points_into(&setting.value, root, env) || is_inside(&target, root) {
            return Some(format!("it includes {}", setting.value));
        }
    } else if names_a_program(key)
        && !matches!(key, "core.hookspath" | "core.fsmonitor")
        && points_into(&setting.value, root, env)
    {
        return Some(format!("it runs {}", setting.value));
    }
    None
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
        let result = self
            .content(args)?
            .output()
            .map_err(|error| error.to_string())?;
        Ok((result.status.success(), result.stdout))
    }

    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        finish(self.operator(args))
    }

    /// Run with no work tree, from the empty directory, so a relative program in the
    /// operator's config resolves to nothing instead of to a file of the pull request.
    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let mut command = self.operator(&[])?;
        command
            .arg(format!("--git-dir={}", git_dir.display()))
            .args(args);
        finish(Ok(command))
    }

    /// Refuse when the operator's environment or config makes a network command run a program,
    /// or read a config file, inside the work tree `root`.
    fn check_network(&self, root: &Path) -> Result<(), String> {
        for name in PROGRAM_VARIABLES {
            if let Some(value) = self.variable(name)
                && points_into(&value.to_string_lossy(), root, &self.env)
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
        for setting in parse_listing(listing.text.as_bytes()) {
            if let Some(why) = tree_program(&setting, root, &self.env) {
                return Err(format!(
                    "{} ({}) is refused: {why}, inside the work tree {}",
                    setting.key,
                    setting.origin,
                    root.display()
                ));
            }
        }
        Ok(())
    }
}
