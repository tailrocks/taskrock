//! The one place that starts Git processes for a restack.

use std::{ffi::OsString, path::Path, process::Command};

use super::{Git, Output};

/// Starts the real `git` with an explicit operator environment.
#[derive(Debug)]
pub struct RealGit {
    env: Vec<(OsString, OsString)>,
}

impl RealGit {
    /// The environment of this process, as the CLI runs it.
    #[must_use]
    pub fn inherited() -> Self {
        Self::with_env(std::env::vars_os().collect())
    }

    /// An explicit, complete operator environment.
    #[must_use]
    pub fn with_env(env: Vec<(OsString, OsString)>) -> Self {
        Self { env }
    }

    fn command(&self, args: &[OsString]) -> Command {
        let mut command = Command::new("git");
        command
            .env_clear()
            .envs(self.env.iter().cloned())
            .args(args);
        command
    }
}

impl Git for RealGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let result = self
            .command(args)
            .output()
            .map_err(|error| error.to_string())?;
        Ok(Output {
            success: result.status.success(),
            text: String::from_utf8_lossy(&result.stdout).into_owned(),
        })
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.command(args)
            .output()
            .map(|result| (result.status.success(), result.stdout))
            .map_err(|error| error.to_string())
    }

    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let mut rooted = vec![
            OsString::from("-C"),
            git_dir.parent().unwrap_or(git_dir).into(),
        ];
        rooted.extend_from_slice(args);
        self.run_os(&rooted)
    }
}
