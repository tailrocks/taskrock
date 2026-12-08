use std::{ffi::OsString, path::PathBuf, process::Command};

#[derive(Debug, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub text: String,
}

pub trait Git {
    /// Run one Git command and capture its status and standard output.
    ///
    /// # Errors
    ///
    /// Returns an error when the process cannot be started.
    fn run(&self, args: &[&str]) -> Result<Output, String>;

    /// Run Git with operating-system arguments.
    ///
    /// # Errors
    ///
    /// Returns an error when an argument cannot be represented by the fake or the process
    /// cannot be started.
    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let args: Result<Vec<_>, _> = args
            .iter()
            .map(|arg| {
                arg.to_str()
                    .ok_or_else(|| "non-UTF-8 Git argument".to_owned())
            })
            .collect();
        self.run(&args?)
    }

    /// Run Git and return its exit status and unmodified standard output bytes.
    ///
    /// # Errors
    ///
    /// Returns an error when the process cannot be started.
    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.run_os(args)
            .map(|output| (output.success, output.text.into_bytes()))
    }

    /// Run Git with text arguments and return its exit status and standard output bytes.
    ///
    /// # Errors
    ///
    /// Returns an error when the process cannot be started.
    fn run_bytes(&self, args: &[&str]) -> Result<(bool, Vec<u8>), String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os_bytes(&args)
    }
}

#[derive(Debug)]
pub struct RealGit;

pub(super) struct HardenedGit<'a> {
    pub(super) git: &'a dyn Git,
}

impl Git for HardenedGit<'_> {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let mut hardened = vec![
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
        ];
        hardened.extend_from_slice(args);
        self.git.run(&hardened)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let mut hardened = vec![
            OsString::from("-c"),
            OsString::from("core.hooksPath=/dev/null"),
            OsString::from("-c"),
            OsString::from("core.fsmonitor=false"),
        ];
        hardened.extend_from_slice(args);
        self.git.run_os(&hardened)
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        let mut hardened = vec![
            OsString::from("-c"),
            OsString::from("core.hooksPath=/dev/null"),
            OsString::from("-c"),
            OsString::from("core.fsmonitor=false"),
        ];
        hardened.extend_from_slice(args);
        self.git.run_os_bytes(&hardened)
    }
}

pub(super) struct RootGit<'a> {
    pub(super) git: &'a dyn Git,
    pub(super) root: PathBuf,
}

impl Git for RootGit<'_> {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let mut rooted = vec![OsString::from("-C"), self.root.as_os_str().to_os_string()];
        rooted.extend(args.iter().map(OsString::from));
        self.git.run_os(&rooted)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let mut rooted = vec![OsString::from("-C"), self.root.as_os_str().to_os_string()];
        rooted.extend_from_slice(args);
        self.git.run_os(&rooted)
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        let mut rooted = vec![OsString::from("-C"), self.root.as_os_str().to_os_string()];
        rooted.extend_from_slice(args);
        self.git.run_os_bytes(&rooted)
    }
}

impl Git for RealGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        let result = Command::new("git")
            .args(args)
            .output()
            .map_err(|error| error.to_string())?;
        Ok(Output {
            success: result.status.success(),
            text: String::from_utf8_lossy(&result.stdout).into_owned(),
        })
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        Command::new("git")
            .args(args)
            .output()
            .map(|result| (result.status.success(), result.stdout))
            .map_err(|error| error.to_string())
    }
}
