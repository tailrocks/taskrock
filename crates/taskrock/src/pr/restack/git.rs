use std::{
    ffi::OsString,
    path::{Path, PathBuf},
};

#[derive(Debug, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub text: String,
}

/// How a program-bearing value of the repository config runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgramValue {
    /// A command line: a program and plain arguments.
    Command,
    /// A credential helper: a command, `!<command>` or a helper name.
    Credential,
    /// A path of a directory or file Git reads or runs from.
    Path,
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

    /// Run a Git command that talks to a remote. `git_dir` is the absolute repository
    /// directory. A spawner may run it from outside the work tree. The default ignores
    /// `git_dir`, which is right for fakes.
    ///
    /// # Errors
    ///
    /// Returns an error when the command is refused or cannot be started.
    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let _ = git_dir;
        self.run_os(args)
    }

    /// Refuse before a network command when the operator's environment or config would run
    /// a program from inside the work tree `root`.
    ///
    /// # Errors
    ///
    /// Returns the refusal text.
    fn check_network(&self, root: &Path) -> Result<(), String> {
        let _ = root;
        Ok(())
    }

    /// The canonical work tree. A fake has none.
    fn work_tree(&self) -> Option<PathBuf> {
        None
    }

    /// Refuse a program-bearing value of the repository config unless it runs a program, or opens
    /// a file, outside the work tree. A fake allows none.
    ///
    /// # Errors
    ///
    /// Returns the refusal text.
    fn check_program(&self, value: &str, how: ProgramValue) -> Result<(), String> {
        let _ = (value, how);
        Err("a program is not allowed here".to_owned())
    }

    /// Run Git with the operator's own environment and config, for commands that only read
    /// settings such as the committer identity.
    ///
    /// # Errors
    ///
    /// Returns an error when the process cannot be started.
    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.run_os(args)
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

pub(super) struct HardenedGit<'a> {
    pub(super) git: &'a dyn Git,
}

fn hardened(args: &[OsString]) -> Vec<OsString> {
    let mut hardened = vec![
        OsString::from("-c"),
        OsString::from("core.hooksPath=/dev/null"),
        OsString::from("-c"),
        OsString::from("core.fsmonitor=false"),
    ];
    hardened.extend_from_slice(args);
    hardened
}

impl Git for HardenedGit<'_> {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.git.run_os(&hardened(args))
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.git.run_os_bytes(&hardened(args))
    }

    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        self.git.network_os(git_dir, &hardened(args))
    }

    fn check_network(&self, root: &Path) -> Result<(), String> {
        self.git.check_network(root)
    }

    fn work_tree(&self) -> Option<PathBuf> {
        self.git.work_tree()
    }

    fn check_program(&self, value: &str, how: ProgramValue) -> Result<(), String> {
        self.git.check_program(value, how)
    }

    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.git.operator_os(&hardened(args))
    }
}

pub(super) struct RootGit<'a> {
    pub(super) git: &'a dyn Git,
    pub(super) root: PathBuf,
}

impl RootGit<'_> {
    fn rooted(&self, args: &[OsString]) -> Vec<OsString> {
        let mut rooted = vec![OsString::from("-C"), self.root.as_os_str().to_os_string()];
        rooted.extend_from_slice(args);
        rooted
    }

    /// Run a command that talks to a remote, from outside the work tree.
    pub(super) fn network(&self, args: &[&str]) -> Result<Output, String> {
        self.git.check_network(&self.root)?;
        let git_dir = self.run(&["rev-parse", "--absolute-git-dir"])?;
        let git_dir = PathBuf::from(git_dir.text.trim());
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.git.network_os(&git_dir, &args)
    }
}

impl Git for RootGit<'_> {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.git.run_os(&self.rooted(args))
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.git.run_os_bytes(&self.rooted(args))
    }

    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.git.operator_os(&self.rooted(args))
    }

    fn work_tree(&self) -> Option<PathBuf> {
        self.git.work_tree()
    }

    fn check_program(&self, value: &str, how: ProgramValue) -> Result<(), String> {
        self.git.check_program(value, how)
    }
}
