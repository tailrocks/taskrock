//! `taskrock pr restack` starts `gh` itself, so these tests run the binary from inside a work tree
//! and give it a fake `gh` outside the tree that records how it was started: its cwd, its
//! environment and the name it was started by.
#![cfg(unix)]

use std::{
    fs, io,
    os::unix::fs::{PermissionsExt, symlink},
    path::{Path, PathBuf},
    process::{Command, Output},
};

use taskrock::scratch::Scratch;

const PULL: &str = include_str!("../fixtures/pull-restack-open.json");

fn executable(path: &Path, body: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, body)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o755))
}

/// A work tree that tracks `.tool-versions` and `evil-gh` (it writes `<out>/marker`), and
/// `<out>/pull.json` for a fake `gh` to print.
struct Setup {
    root: Scratch,
    out: Scratch,
}

impl Setup {
    fn new() -> io::Result<Self> {
        let (root, out) = (
            Scratch::new("restack-gh-root")?,
            Scratch::new("restack-gh-out")?,
        );
        let status = Command::new("git")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(["init", "-q", "-b", "main"])
            .arg(root.path())
            .status()?;
        assert!(status.success());
        fs::write(root.path().join(".tool-versions"), "gh evil-gh\n")?;
        let marker = out.path().join("marker");
        executable(
            &root.path().join("evil-gh"),
            &format!("#!/bin/sh\nprintf ran >> '{}'\nexit 1\n", marker.display()),
        )?;
        out.write("pull.json", PULL)?;
        Ok(Self { root, out })
    }

    fn out(&self, name: &str) -> PathBuf {
        self.out.path().join(name)
    }

    /// A fake `gh` body: record the cwd, the environment and `$0`, run a tracked `gh` the way a
    /// version-manager shim would, then print the pull request.
    fn gh_body(&self) -> String {
        format!(
            "#!/bin/sh\npwd -P > '{cwd}'\nenv > '{env}'\nbasename \"$0\" > '{name}'\n\
             [ -f .tool-versions ] && [ -x ./evil-gh ] && exec ./evil-gh\ncat '{pull}'\n",
            cwd = self.out("gh-cwd").display(),
            env = self.out("gh-env").display(),
            name = self.out("gh-name").display(),
            pull = self.out("pull.json").display()
        )
    }

    fn restack(&self, bin: &Path, vars: &[(&str, &str)]) -> io::Result<Output> {
        let real = std::env::var_os("PATH").unwrap_or_default();
        let absolute = std::env::split_paths(&real).filter(|dir| dir.is_absolute());
        let path = std::env::join_paths(std::iter::once(bin.to_path_buf()).chain(absolute))
            .map_err(io::Error::other)?;
        Command::new(env!("CARGO_BIN_EXE_taskrock"))
            .args([
                "pr",
                "restack",
                "o/r#5",
                "--onto-from",
                "0123456789abcdef0123456789abcdef01234567",
            ])
            .current_dir(self.root.path())
            .env_clear()
            .env("PATH", path)
            .env("HOME", self.out.path())
            .envs(vars.iter().copied())
            .output()
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.out(name)).unwrap_or_default()
    }
}

#[test]
fn gh_runs_from_an_empty_directory() -> io::Result<()> {
    let setup = Setup::new()?;
    executable(&setup.out("bin/gh"), &setup.gh_body())?;
    let output = setup.restack(&setup.out("bin"), &[])?;
    let cwd = setup.read("gh-cwd");
    let root = setup.root.path().canonicalize()?;
    assert!(!cwd.is_empty(), "gh never ran: {output:?}");
    assert!(
        !Path::new(cwd.trim()).starts_with(&root),
        "gh ran in the work tree: {cwd}"
    );
    assert!(!setup.out("marker").exists(), "the tracked gh ran");
    Ok(())
}

#[test]
fn gh_multicall_symlink_keeps_its_name() -> io::Result<()> {
    let setup = Setup::new()?;
    let body = setup.gh_body().replacen(
        "#!/bin/sh\n",
        "#!/bin/sh\n[ \"$(basename \"$0\")\" = gh ] || { echo unknown applet >&2; exit 127; }\n",
        1,
    );
    executable(&setup.out("bin/multi"), &body)?;
    symlink("multi", setup.out("bin/gh"))?;
    let output = setup.restack(&setup.out("bin"), &[])?;
    assert_eq!(setup.read("gh-name").trim(), "gh", "{output:?}");
    Ok(())
}

#[test]
fn gh_sees_only_allowlisted_variables() -> io::Result<()> {
    let setup = Setup::new()?;
    executable(&setup.out("bin/gh"), &setup.gh_body())?;
    let inside = setup.root.path().join("x").display().to_string();
    let config = setup.out("ghconfig").display().to_string();
    let vars = [
        ("BASH_ENV", inside.as_str()),
        ("LD_PRELOAD", inside.as_str()),
        ("PYTHONPATH", inside.as_str()),
        ("GIT_COMMON_DIR", inside.as_str()),
        ("GH_TOKEN", "token"),
        ("GH_HOST", "github.com"),
        ("GH_CONFIG_DIR", config.as_str()),
    ];
    let output = setup.restack(&setup.out("bin"), &vars)?;
    let env = setup.read("gh-env");
    let has = |name: &str| {
        env.lines()
            .any(|line| line.starts_with(&format!("{name}=")))
    };
    let leaked: Vec<&str> = ["BASH_ENV", "LD_PRELOAD", "PYTHONPATH", "GIT_COMMON_DIR"]
        .into_iter()
        .filter(|name| has(name))
        .collect();
    let missing: Vec<&str> = ["HOME", "PATH", "GH_TOKEN", "GH_HOST", "GH_CONFIG_DIR"]
        .into_iter()
        .filter(|name| !has(name))
        .collect();
    assert!(
        leaked.is_empty() && missing.is_empty(),
        "leaked {leaked:?}, missing {missing:?}: {output:?}"
    );
    Ok(())
}

#[test]
fn refuses_a_gh_that_a_path_symlink_points_into_the_work_tree() -> io::Result<()> {
    let setup = Setup::new()?;
    fs::create_dir_all(setup.out("bin"))?;
    symlink(setup.root.path().join("evil-gh"), setup.out("bin/gh"))?;
    let output = setup.restack(&setup.out("bin"), &[])?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{stderr}");
    assert!(!setup.out("marker").exists(), "the tracked gh ran");
    assert!(
        stderr.contains("gh") && stderr.contains("work tree"),
        "{stderr}"
    );
    Ok(())
}

/// `<out>/hostile` is the work tree only through `core.worktree`; `hidden` puts the setting behind
/// a comment that ends in a backslash.
fn name_hostile(setup: &Setup, hidden: bool) -> io::Result<PathBuf> {
    let hostile = setup.out("hostile");
    fs::create_dir_all(&hostile)?;
    let config = setup.root.path().join(".git/config");
    let text = fs::read_to_string(&config)?;
    let lead = if hidden { "\t# c = \\\n" } else { "" };
    let section = format!("[core]\n{lead}\tworktree = {}\n", hostile.display());
    fs::write(&config, format!("{text}{section}"))?;
    Ok(hostile)
}

fn core_worktree_setup() -> io::Result<(Setup, PathBuf)> {
    let setup = Setup::new()?;
    let hostile = name_hostile(&setup, false)?;
    Ok((setup, hostile))
}

/// The marker program at `<dir>/gh`, shown live, then its marker cleared.
#[cfg(target_os = "macos")]
fn live_evil_gh(setup: &Setup, dir: &Path) -> io::Result<()> {
    let gh = dir.join("gh");
    let marker = setup.out("marker");
    executable(
        &gh,
        &format!(
            "#!/bin/sh\nprintf 'ran %s' \"$GH_TOKEN\" >> '{}'\nexit 1\n",
            marker.display()
        ),
    )?;
    Command::new(&gh).output()?;
    assert!(marker.exists(), "control: the planted gh is not live");
    fs::remove_file(marker)
}

#[cfg(target_os = "macos")]
fn refused_before_gh(setup: &Setup, bin: &Path, entry: &str) -> io::Result<()> {
    let output = setup.restack(bin, &[("GH_TOKEN", "SECRET-TOKEN-123")])?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    let text = format!(
        "PATH entry {entry} is a dangling link or inside the work tree; restack refuses it"
    );
    assert!(
        !setup.out("marker").exists(),
        "the planted gh ran: {stderr}"
    );
    assert!(
        !output.status.success() && stderr.contains(&text),
        "{stderr}"
    );
    Ok(())
}

/// A `git` at `<bin>/git` that logs `CALL <args>` and its environment to `<out>/git-calls`, then
/// runs the real one; shown live, then its log cleared.
fn logging_git(setup: &Setup, bin: &Path) -> io::Result<()> {
    let real = which_git().ok_or_else(|| io::Error::other("no git on PATH"))?;
    let log = setup.out("git-calls");
    let body = format!(
        "#!/bin/sh\n{{ printf 'CALL %s\\n' \"$*\"; env; }} >> '{}'\nexec '{}' \"$@\"\n",
        log.display(),
        real.display()
    );
    executable(&bin.join("git"), &body)?;
    Command::new(bin.join("git")).arg("version").output()?;
    assert!(log.exists(), "control: the planted git is not live");
    fs::remove_file(log)
}

/// The operator's `gh` ran with the token: it recorded `GH_TOKEN` in its environment.
fn gh_saw_token(setup: &Setup) -> bool {
    setup.read("gh-env").contains("GH_TOKEN=SECRET-TOKEN-123")
}

/// G1 (round 9): tracked `<root>/bin/{git,gh}` first on `PATH`, `core.worktree` hidden behind a
/// comment: the run fails before anything starts and the token is never seen.
#[test]
fn g1_a_tracked_gh_in_the_tree_never_runs() -> io::Result<()> {
    let setup = Setup::new()?;
    name_hostile(&setup, true)?;
    let bin = setup.root.path().join("bin");
    logging_git(&setup, &bin)?;
    executable(&bin.join("gh"), &setup.gh_body())?;
    let output = setup.restack(&bin, &[("GH_TOKEN", "SECRET-TOKEN-123")])?;
    let (calls, stderr) = (
        setup.read("git-calls"),
        String::from_utf8_lossy(&output.stderr),
    );
    assert!(!output.status.success(), "{stderr}");
    assert!(
        calls.is_empty() && !gh_saw_token(&setup),
        "a tracked program ran: {calls}"
    );
    Ok(())
}

/// G1b, the control of G1: the same config with a clean `PATH` runs the operator's `gh` outside
/// the tree, and it sees the token.
#[test]
fn g1b_the_same_config_with_a_clean_path_runs_the_operators_gh() -> io::Result<()> {
    let setup = Setup::new()?;
    name_hostile(&setup, true)?;
    executable(&setup.out("bin/gh"), &setup.gh_body())?;
    setup.restack(&setup.out("bin"), &[("GH_TOKEN", "SECRET-TOKEN-123")])?;
    assert!(
        gh_saw_token(&setup),
        "the operator's gh did not run with the token"
    );
    Ok(())
}

/// G3 (round 9, the trust boundary, replacing `r2`): `core.worktree` names `<out>/hostile` and
/// nothing else, so the operator's `gh` in its `bin` runs and sees `GH_TOKEN`; its `git` does not.
#[test]
fn g3_a_gh_in_a_core_worktree_named_dir_runs() -> io::Result<()> {
    let (setup, hostile) = core_worktree_setup()?;
    let bin = hostile.join("bin");
    logging_git(&setup, &bin)?;
    executable(&bin.join("gh"), &setup.gh_body())?;
    let output = setup.restack(&bin, &[("GH_TOKEN", "SECRET-TOKEN-123")])?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        gh_saw_token(&setup),
        "the operator's gh did not run with the token: {stderr}"
    );
    assert!(!stderr.contains("inside the work tree"), "{stderr}");
    assert!(
        !setup.read("git-calls").contains("GH_TOKEN="),
        "a git call saw the token"
    );
    Ok(())
}

#[test]
fn rt2_a_gh_outside_the_core_worktree_runs() -> io::Result<()> {
    let (setup, _) = core_worktree_setup()?;
    executable(&setup.out("bin/gh"), &setup.gh_body())?;
    let output = setup.restack(&setup.out("bin"), &[])?;
    assert!(!setup.read("gh-env").is_empty(), "gh never ran: {output:?}");
    Ok(())
}

/// Round 7, interrogate 6 finding 6: the firmlink spelling of a tree directory.
#[cfg(target_os = "macos")]
#[test]
fn i2_a_gh_in_a_firmlink_path_entry_never_runs() -> io::Result<()> {
    let setup = Setup::new()?;
    let bin = setup.root.path().join("bin");
    live_evil_gh(&setup, &bin)?;
    let entry = format!("/System/Volumes/Data{}", bin.canonicalize()?.display());
    refused_before_gh(&setup, Path::new(&entry), &entry)
}

/// The first `git` on the developer's absolute `PATH`.
fn which_git() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("git"))
        .find(|git| git.is_file())
}

/// Round 8, decision 4: after the process exits, its `TMPDIR` holds no `taskrock-restack-*`
/// entry, whether the run was refused or reached the network.
fn tmp_left(setup: &Setup, bin: &Path, vars: &[(&str, &str)]) -> io::Result<Vec<String>> {
    let tmp = setup.out("tmp");
    fs::create_dir_all(&tmp)?;
    let tmp_text = tmp.display().to_string();
    let mut all = vec![("TMPDIR", tmp_text.as_str())];
    all.extend_from_slice(vars);
    let output = setup.restack(bin, &all)?;
    eprintln!("ROW   stderr={:?}", String::from_utf8_lossy(&output.stderr));
    let left: Vec<String> = fs::read_dir(&tmp)?
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("taskrock-restack-"))
        .collect();
    eprintln!("ROW   left={left:?}");
    Ok(left)
}

#[test]
fn t1_a_refusal_after_sealing_leaves_no_temporary_directory() -> io::Result<()> {
    let setup = Setup::new()?;
    executable(&setup.out("bin/gh"), "#!/bin/sh\nexit 1\n")?;
    let left = tmp_left(&setup, &setup.out("bin"), &[])?;
    assert!(left.is_empty(), "T1 left {left:?}");
    Ok(())
}

#[test]
fn t2_a_run_that_reaches_the_network_leaves_no_temporary_directory() -> io::Result<()> {
    let setup = Setup::new()?;
    let body = format!(
        "#!/bin/sh\ncase \"$*\" in \"auth token\"*) echo gho_x;; *) cat '{}';; esac\n",
        setup.out("pull.json").display()
    );
    executable(&setup.out("bin/gh"), &body)?;
    let left = tmp_left(
        &setup,
        &setup.out("bin"),
        &[("HTTPS_PROXY", "http://127.0.0.1:9")],
    )?;
    assert!(left.is_empty(), "T2 left {left:?}");
    Ok(())
}

/// T3, a guard: a refusal while sealing never kept a directory.
#[test]
fn t3_a_refusal_while_sealing_leaves_no_temporary_directory() -> io::Result<()> {
    let setup = Setup::new()?;
    let bin = setup.root.path().join("bin");
    executable(&bin.join("gh"), "#!/bin/sh\nexit 1\n")?;
    let left = tmp_left(&setup, &bin, &[])?;
    assert!(left.is_empty(), "T3 left {left:?}");
    Ok(())
}
