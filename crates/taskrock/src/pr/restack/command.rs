//! The one place that starts Git processes for a restack.
//!
//! Every command runs the `git` that the sealed environment names (canonical, outside the work
//! tree), with exactly that environment after `env_clear()`, from an empty scratch directory,
//! with the repository named by `-C` or `--git-dir`. No command sees `GIT_CONFIG`,
//! `GIT_EXEC_PATH`, `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` or an injected `GIT_CONFIG_*`
//! setting. Three kinds:
//! - content commands read or rewrite the pull request's tree. They see no operator config,
//!   no program-bearing variables and never sign;
//! - network commands (`fetch`, push) get an empty operator config plus the allowlisted
//!   settings of `network_config`, and run with no work tree;
//! - operator commands only read settings, such as the committer identity.

use std::{
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::Command,
    sync::OnceLock,
};

use crate::scratch::Scratch;

use super::{
    Git, Output, ProgramValue,
    config_guard::parse_listing,
    network_config,
    program_path::{self, Context, canonical, plain_program, single_program},
    sealed::{Sealed, no_work_tree, work_tree_of},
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

/// Variables Git runs through a shell. Each word is checked, like a config program value.
const SHELL_PROGRAMS: [&str; 2] = ["GIT_SSH_COMMAND", "GIT_PROXY_COMMAND"];

/// Variables that are one program path, which Git never splits into words.
const SINGLE_PROGRAMS: [&str; 3] = ["GIT_SSH", "GIT_ASKPASS", "SSH_ASKPASS"];

type Cached<T> = OnceLock<Result<T, String>>;

/// Starts the real `git` with an explicit operator environment.
#[derive(Debug)]
pub struct RealGit {
    env: Vec<(OsString, OsString)>,
    /// The canonical work tree the process runs in: the nearest ancestor of its cwd that holds
    /// `.git`. Every spawn is refused when there is none.
    root: Option<PathBuf>,
    sealed: Cached<Sealed>,
    empty: Cached<Scratch>,
    forwarded: Cached<Vec<String>>,
    exec_path: OnceLock<Vec<PathBuf>>,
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
        Self {
            env,
            root: root.map(|root| canonical(&root)),
            sealed: OnceLock::new(),
            empty: OnceLock::new(),
            forwarded: OnceLock::new(),
            exec_path: OnceLock::new(),
        }
    }

    /// The sealed environment, built and checked once before the first spawn.
    fn sealed(&self) -> Result<&Sealed, String> {
        self.sealed
            .get_or_init(|| {
                let root = self.root.as_deref().ok_or_else(no_work_tree)?;
                Sealed::new(&self.env, root)
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    fn root(&self) -> Result<&Path, String> {
        self.sealed().map(Sealed::root)
    }

    /// `git` from the sealed environment, started from the empty directory, with `keep`
    /// deciding which of its variables the command sees.
    fn command(&self, keep: impl Fn(&OsStr) -> bool) -> Result<Command, String> {
        let sealed = self.sealed()?;
        let empty = self
            .empty
            .get_or_init(|| Scratch::new("restack-spawn").map_err(|error| error.to_string()))
            .as_ref()
            .map_err(Clone::clone)?;
        let mut command = Command::new(sealed.git());
        command
            .env_clear()
            .envs(sealed.vars().filter(|(name, _)| keep(name)))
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
            .args(["-c", "commit.gpgSign=false", "-C"])
            .arg(self.root()?)
            .args(args);
        Ok(command)
    }

    /// Where programs are looked for: the sealed environment and Git's exec path.
    fn context(&self) -> Result<Context<'_>, String> {
        let sealed = self.sealed()?;
        let exec_path = self.exec_path.get_or_init(|| self.read_exec_path());
        Ok(Context {
            env: sealed.env(),
            root: sealed.root(),
            exec_path,
        })
    }

    /// The operator settings a network command may use, read once from the work tree.
    fn forwarded(&self) -> Result<&[String], String> {
        self.forwarded
            .get_or_init(|| {
                let context = self.context()?;
                for name in SHELL_PROGRAMS {
                    if let Some(value) = program_path::lookup(context.env, name) {
                        plain_program(&value.to_string_lossy(), "", false, &context)
                            .map_err(|why| format!("{name} is refused: {why}"))?;
                    }
                }
                for name in SINGLE_PROGRAMS {
                    if let Some(value) = program_path::lookup(context.env, name) {
                        single_program(&value.to_string_lossy(), &context)
                            .map_err(|why| format!("{name} is refused: {why}"))?;
                    }
                }
                let listing = finish(self.operator(&[
                    "-C".into(),
                    context.root.into(),
                    "config".into(),
                    "--show-origin".into(),
                    "--null".into(),
                    "--list".into(),
                ]))?;
                if !listing.success {
                    return Err("cannot read the operator config".to_owned());
                }
                network_config::forward(&parse_listing(listing.text.as_bytes()), &context)
            })
            .as_ref()
            .map(Vec::as_slice)
            .map_err(Clone::clone)
    }

    fn read_exec_path(&self) -> Vec<PathBuf> {
        self.operator(&["--exec-path".into()])
            .and_then(|command| finish(Ok(command)))
            .ok()
            .filter(|output| output.success)
            .map(|output| PathBuf::from(output.text.trim()))
            .into_iter()
            .collect()
    }
}

fn scrubbed(name: &OsStr) -> bool {
    SCRUBBED.contains(&name.to_string_lossy().as_ref())
}

fn finish(command: Result<Command, String>) -> Result<Output, String> {
    let result = command?.output().map_err(|error| error.to_string())?;
    Ok(Output {
        success: result.status.success(),
        text: String::from_utf8_lossy(&result.stdout).into_owned(),
    })
}

fn scrubbed_config_files(name: &OsStr) -> bool {
    matches!(
        name.to_string_lossy().as_ref(),
        "GIT_CONFIG_GLOBAL" | "GIT_CONFIG_SYSTEM" | "GIT_CONFIG_NOSYSTEM"
    )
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

    /// Run with no work tree and an empty operator config plus the allowlisted settings.
    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let forwarded = self.forwarded()?;
        let mut command = self.command(|name| !scrubbed_config_files(name))?;
        command
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["-c", "protocol.ext.allow=never"]);
        for setting in forwarded {
            command.args(["-c", setting]);
        }
        command
            .arg(format!("--git-dir={}", git_dir.display()))
            .args(args);
        finish(Ok(command))
    }

    /// Refuse when the work tree differs from the one Git reports, or when the operator's
    /// environment or config makes a network command run or read something inside it.
    fn check_network(&self, root: &Path) -> Result<(), String> {
        let ours = self.root()?;
        if ours != canonical(root) {
            return Err(format!(
                "the work tree found from the current directory ({}) is not the repository root ({})",
                ours.display(),
                root.display()
            ));
        }
        self.forwarded().map(drop)
    }

    fn work_tree(&self) -> Option<PathBuf> {
        self.root().ok().map(Path::to_path_buf)
    }

    fn check_program(&self, value: &str, how: ProgramValue) -> Result<(), String> {
        let context = self.context()?;
        match how {
            ProgramValue::Command => plain_program(value, "", false, &context).map(drop),
            ProgramValue::Credential => program_path::credential_helper(value, &context).map(drop),
            ProgramValue::Path => {
                let path = Path::new(value);
                (path.is_absolute() && !program_path::is_inside(path, context.root))
                    .then_some(())
                    .ok_or_else(|| {
                        format!("{value:?} is not an absolute path outside the work tree")
                    })
            }
        }
    }
}
