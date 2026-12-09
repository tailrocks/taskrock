//! `taskrock pr restack` runs from the work tree, so a relative or symlinked `PATH` entry
//! that names a tracked directory must be refused before any Git command starts. The
//! restack unit tests cannot reproduce this: their process cwd is not the fixture's work tree.
#![cfg(unix)]

use std::{
    fs, io,
    os::unix::fs::{PermissionsExt, symlink},
    path::Path,
    process::{Command, Output},
};

use taskrock::scratch::Scratch;

const PULL: &str = include_str!("../fixtures/pull-restack-open.json");

fn run_git(root: &Path, args: &[&str]) -> io::Result<()> {
    let status = Command::new("git")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .arg("-C")
        .arg(root)
        .args(args)
        .status()?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| io::Error::other(format!("git {args:?} failed")))
}

fn executable(path: &Path, body: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, body)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))
}

/// A work tree that tracks `shimgit/git` (it writes `<out>/marker`) and a fake `gh` in
/// `<out>/bin` that answers every call with the open pull request.
struct Setup {
    root: Scratch,
    out: Scratch,
}

impl Setup {
    fn new() -> io::Result<Self> {
        let (root, out) = (
            Scratch::new("restack-path-root")?,
            Scratch::new("restack-path-out")?,
        );
        run_git(root.path(), &["init", "-q", "-b", "main"])?;
        run_git(root.path(), &["config", "user.name", "T"])?;
        run_git(root.path(), &["config", "user.email", "t@example.com"])?;
        let marker = out.path().join("marker");
        executable(
            &root.path().join("shimgit/git"),
            &format!("#!/bin/sh\nprintf ran >> '{}'\nexit 1\n", marker.display()),
        )?;
        let gh_marker = out.path().join("marker-gh");
        for tracked in ["shimgit/gh", "gh"] {
            executable(
                &root.path().join(tracked),
                &format!(
                    "#!/bin/sh\nprintf ran >> '{}'\nexit 1\n",
                    gh_marker.display()
                ),
            )?;
        }
        fs::write(root.path().join("f"), "x\n")?;
        run_git(root.path(), &["add", "."])?;
        run_git(root.path(), &["commit", "-qm", "base"])?;
        let pull = out.write("pull.json", PULL)?;
        executable(
            &out.path().join("bin/gh"),
            &format!(
                "#!/bin/sh\nenv > '{}/gh-env'\ncat '{}'\n",
                out.path().display(),
                pull.display()
            ),
        )?;
        Ok(Self { root, out })
    }

    /// Run the restack from `cwd` with `path_head` in front of the real `PATH`.
    fn restack(&self, cwd: &Path, path_head: &str) -> io::Result<Output> {
        self.restack_in(cwd, path_head, None)
    }

    fn restack_in(&self, cwd: &Path, path_head: &str, tmpdir: Option<&Path>) -> io::Result<Output> {
        let real = std::env::var("PATH").unwrap_or_default();
        let bin = self.out.path().join("bin");
        let mut command = Command::new(env!("CARGO_BIN_EXE_taskrock"));
        if let Some(tmpdir) = tmpdir {
            command.env("TMPDIR", tmpdir);
        }
        command
            .args([
                "pr",
                "restack",
                "o/r#5",
                "--onto-from",
                "0123456789abcdef0123456789abcdef01234567",
            ])
            .current_dir(cwd)
            .env("PATH", format!("{path_head}:{}:{real}", bin.display()))
            .output()
    }

    fn tracked_git_ran(&self) -> bool {
        self.out.path().join("marker").exists()
    }

    fn tracked_gh_ran(&self) -> bool {
        self.out.path().join("marker-gh").exists()
    }
}

fn assert_refused_naming_path(setup: &Setup, output: &Output) {
    assert!(!setup.tracked_git_ran(), "the tracked git ran");
    assert!(!output.status.success());
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.contains("PATH"),
        "refusal does not name PATH: {stderr}"
    );
}

#[test]
fn restack_refuses_a_relative_path_entry_before_git_runs() -> io::Result<()> {
    let setup = Setup::new()?;
    let output = setup.restack(setup.root.path(), "shimgit")?;
    assert_refused_naming_path(&setup, &output);
    Ok(())
}

#[test]
fn restack_refuses_a_path_entry_reached_through_a_symlinked_cwd() -> io::Result<()> {
    let setup = Setup::new()?;
    let link = setup.out.path().join("link");
    symlink(setup.root.path(), &link)?;
    let output = setup.restack(&link, &format!("{}/shimgit", link.display()))?;
    assert_refused_naming_path(&setup, &output);
    Ok(())
}

/// Outside every repository there is no work tree to guard. Git finds one from the scratch
/// directory when `TMPDIR` points into it, so the restack must refuse before any spawn.
#[test]
fn restack_refuses_when_the_cwd_has_no_work_tree_and_tmpdir_is_inside_one() -> io::Result<()> {
    let setup = Setup::new()?;
    let tmp = setup.root.path().join(".tmpx");
    fs::create_dir(&tmp)?;
    fs::write(setup.root.path().join(".git/info/exclude"), ".tmpx\n")?;
    let elsewhere = setup.out.path().join("elsewhere");
    fs::create_dir(&elsewhere)?;
    let head = format!("{}/shimgit", setup.root.path().display());
    let output = setup.restack_in(&elsewhere, &head, Some(&tmp))?;
    assert!(!setup.tracked_git_ran(), "the tracked git ran");
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("work tree"));
    Ok(())
}

fn assert_gh_never_ran(setup: &Setup, output: &Output) {
    assert!(
        !setup.tracked_gh_ran(),
        "the tracked gh ran before the PATH check"
    );
    assert!(!setup.tracked_git_ran(), "the tracked git ran");
    assert!(!output.status.success());
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.contains("PATH"),
        "refusal does not name PATH: {stderr}"
    );
}

/// `gh` runs first, so the sealed `PATH` must be checked before it, not at the first Git spawn.
#[test]
fn restack_never_runs_a_tracked_gh_found_through_a_relative_path_entry() -> io::Result<()> {
    let setup = Setup::new()?;
    let output = setup.restack(setup.root.path(), "shimgit")?;
    assert_gh_never_ran(&setup, &output);
    Ok(())
}

#[test]
fn restack_never_runs_a_tracked_gh_found_through_an_empty_path_entry() -> io::Result<()> {
    let setup = Setup::new()?;
    let output = setup.restack(setup.root.path(), "")?;
    assert_gh_never_ran(&setup, &output);
    Ok(())
}

#[test]
fn restack_never_runs_a_tracked_gh_found_through_an_absolute_work_tree_entry() -> io::Result<()> {
    let setup = Setup::new()?;
    let head = format!("{}/shimgit", setup.root.path().display());
    let output = setup.restack(setup.root.path(), &head)?;
    assert_gh_never_ran(&setup, &output);
    Ok(())
}

/// `gh` gets the sealed environment and nothing else: the variables that move Git to other
/// files are gone, even when the operator sets them.
#[test]
fn restack_runs_gh_without_the_variables_that_redirect_git() -> io::Result<()> {
    let setup = Setup::new()?;
    let real = std::env::var("PATH").unwrap_or_default();
    let bin = setup.out.path().join("bin");
    Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .args([
            "pr",
            "restack",
            "o/r#5",
            "--onto-from",
            "0123456789abcdef0123456789abcdef01234567",
        ])
        .current_dir(setup.root.path())
        .env("PATH", format!("{}:{real}", bin.display()))
        .env("GIT_DIR", "/nonexistent")
        .env("GIT_EXEC_PATH", "/nonexistent")
        .env("GIT_CONFIG_COUNT", "1")
        .output()?;
    let seen = fs::read_to_string(setup.out.path().join("gh-env"))?;
    for name in ["GIT_DIR=", "GIT_EXEC_PATH=", "GIT_CONFIG_COUNT="] {
        assert!(!seen.contains(name), "gh saw {name}");
    }
    assert!(seen.contains("PATH="), "gh lost PATH: {seen}");
    Ok(())
}
