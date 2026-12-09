//! Starting a checked program by a path nobody else can change.
//!
//! A program found on `PATH` is checked at its canonical file. Starting it again by the name
//! it was found under would follow `PATH` links a second time, and a link swapped after the
//! check would run something else. So each program is started through a link in a private
//! (0700) directory of this run, named as it was found (a multicall binary, or a script reading
//! `$0`, still sees its name), that points at the canonical file that was checked.

use std::{
    ffi::OsString,
    io::ErrorKind,
    path::{Path, PathBuf},
    process::Command,
};

use crate::scratch::Scratch;

use super::program_path::{Program, find_in, lookup};

/// The private directory of the links.
#[derive(Debug)]
pub(super) struct Launcher {
    bin: Scratch,
}

impl Launcher {
    /// A launcher whose links live in a new private directory under `base`.
    pub(super) fn new(base: &Path) -> Result<Self, String> {
        let bin = Scratch::new_in(base, "restack-bin")
            .map_err(|error| format!("cannot make a directory in {}: {error}", base.display()))?;
        Ok(Self { bin })
    }

    pub(super) fn dir(&self) -> &Path {
        self.bin.path()
    }

    /// The path that starts `program`: a link to its canonical file, made once.
    pub(super) fn path(&self, program: &Program) -> Result<PathBuf, String> {
        if cfg!(not(unix)) {
            return Ok(program.resolved.clone());
        }
        let name = program
            .found
            .file_name()
            .ok_or_else(|| format!("{} has no file name", program.found.display()))?;
        let link = self.bin.path().join(name);
        let failed = |error: std::io::Error| format!("{}: {error}", link.display());
        match make_link(&program.resolved, &link) {
            Ok(()) => Ok(link),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                let target = std::fs::read_link(&link).map_err(failed)?;
                (target == program.resolved)
                    .then_some(link.clone())
                    .ok_or_else(|| format!("{} already names another program", link.display()))
            }
            Err(error) => Err(failed(error)),
        }
    }

    /// A command that starts `program` through its link.
    pub(super) fn command(&self, program: &Program) -> Result<Command, String> {
        Ok(Command::new(self.path(program)?))
    }
}

#[cfg(unix)]
fn make_link(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(not(unix))]
fn make_link(_: &Path, _: &Path) -> std::io::Result<()> {
    Ok(())
}

/// Git starts `ssh` by name from `PATH` for every SSH remote. Unless the operator chose a
/// program (`GIT_SSH`, `GIT_SSH_COMMAND`), set `GIT_SSH` to the launcher's link to the `ssh`
/// found now, so a `PATH` link swapped later is never followed.
pub(super) fn pin_ssh(
    env: &mut Vec<(OsString, OsString)>,
    path: &[PathBuf],
    roots: &[PathBuf],
    launcher: &Launcher,
) -> Result<(), String> {
    if lookup(env, "GIT_SSH").is_some() || lookup(env, "GIT_SSH_COMMAND").is_some() {
        return Ok(());
    }
    match find_in("ssh", path, roots) {
        Ok(ssh) => {
            env.push(("GIT_SSH".into(), launcher.path(&ssh)?.into_os_string()));
            Ok(())
        }
        Err(why) if why.ends_with("is not on PATH") => Ok(()),
        Err(why) => Err(format!("PATH is refused: {why}")),
    }
}
