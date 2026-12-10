//! Fixtures for the operator-config tests: a repository whose pull request tracks a program,
//! the operator's environment, and a local bare origin. The test double only sends a network
//! command to the bare origin instead of the derived remote. Every environment and working-directory decision
//! belongs to `RealGit`.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use crate::{error::Error, scratch::Scratch};

use super::super::{Git, Output, Place, Query, RealGit};
use super::hub::{Hub, Listed};
pub(super) use super::operator_proxy::Proxy;
use super::real_git::{Repo, git};
use super::support::link;

pub(super) const SSH: &str = "git@github.com:o/r";
pub(super) const HTTPS: &str = "https://github.com/o/r";
pub(super) const FAIL: &str = "exit 1\n";
pub(super) const NO_ATTRIBUTES: &str = "";

/// A repository on `feat/child` whose first commit tracks `prog`, a bare origin holding
/// `main` and `feat/child`, and a marker file outside the work tree that `prog` writes.
pub(super) struct Fixture {
    repo: Scratch,
    pub(super) out: Scratch,
    pub(super) base: String,
    pub(super) old: String,
    /// What GitHub lists for a commit. Pull request 4, merged, brought `base` to the default branch.
    pub(super) listed: Vec<Listed>,
}

/// The committer every fixture's repository config names.
pub(super) const COMMITTER: &str = "t@example.com";

impl Fixture {
    pub(super) fn new(prog_body: &str, attributes: &str, origin: &str) -> Self {
        let (repo, out) = (scratch("repo"), scratch("out"));
        let path = repo.path().to_path_buf();
        let origin_dir = out.path().join("origin.git");
        let marker = out.path().join("marker");
        assert!(git(&path, &["init", "-q", "-b", "main"]));
        assert!(git(&path, &["config", "user.email", COMMITTER]));
        assert!(git(&path, &["config", "user.name", "T"]));
        write(&path, "f", "line\n");
        commit(&path, &["f"], "base");
        let parent = rev(&path);
        assert!(git(&path, &["checkout", "-qb", "feat/child"]));
        let script = format!(
            "#!/bin/sh\nprintf ran >> '{}'\n{prog_body}",
            marker.display()
        );
        write(&path, "prog", &script);
        fs::set_permissions(path.join("prog"), fs::Permissions::from_mode(0o755)).expect("chmod");
        let mut tracked = plant_tracked_files(&path, out.path());
        if !attributes.is_empty() {
            write(&path, ".gitattributes", attributes);
            tracked.push(".gitattributes");
        }
        commit(&path, &tracked, "tools");
        write(&path, "f", "feat\n");
        commit(&path, &["f"], "feature");
        let old = rev(&path);
        assert!(git(&path, &["checkout", "-q", "main"]));
        // Only the merge-driver cases need the default branch to edit the same line.
        let target = if attributes.contains("merge=") {
            "f"
        } else {
            "t"
        };
        write(&path, target, "main\n");
        commit(&path, &[target], "target");
        let bare_text = origin_dir.to_str().expect("utf8");
        assert!(git(&path, &["init", "--bare", "-q", bare_text]));
        let landed = format!("{parent}:refs/pull/4/head");
        let refs = ["main:main", "feat/child:feat/child", &landed];
        assert!(git(
            &path,
            &[&["push", "-q", bare_text], &refs[..]].concat()
        ));
        assert!(git(&path, &["checkout", "-q", "feat/child"]));
        assert!(git(&path, &["remote", "add", "origin", origin]));
        fs::copy(path.join("prog"), out.path().join("prog")).expect("absolute copy");
        Self {
            repo,
            out,
            listed: vec![Listed::merged(4, &[&parent])],
            base: parent,
            old,
        }
    }

    /// GitHub for this fixture, with pull request 5 at `head` and `token`.
    pub(super) fn hub(&self, head: &str, token: &str) -> Hub {
        Hub::new(head, token, &self.listed)
    }

    /// Pull request `number` was merged into the default branch with `head`, holding `commits`.
    pub(super) fn land(&mut self, number: u64, head: &str, commits: &[&str]) {
        self.publish_pull(number, head);
        self.listed.push(Listed::merged(number, commits));
    }

    /// The origin's `refs/pull/<number>/head`.
    pub(super) fn publish_pull(&self, number: u64, head: &str) {
        let bare = self.bare().display().to_string();
        let spec = format!("{head}:refs/pull/{number}/head");
        assert!(git(&self.path(), &["push", "-q", "-f", &bare, &spec]));
    }

    pub(super) fn path(&self) -> PathBuf {
        self.repo.path().to_path_buf()
    }
    pub(super) fn marker(&self) -> PathBuf {
        self.out.path().join("marker")
    }
    pub(super) fn outside_prog(&self) -> PathBuf {
        self.out.path().join("prog")
    }
    pub(super) fn bare(&self) -> PathBuf {
        self.out.path().join("origin.git")
    }
    pub(super) fn config(&self, key: &str, value: &str) {
        assert!(git(&self.path(), &["config", key, value]), "config {key}");
    }
    pub(super) fn head(&self) -> String {
        rev(&self.path())
    }
    /// The operator's global config, a file outside the work tree, as an ambient variable.
    pub(super) fn global(&self, text: &str) -> (&'static str, String) {
        let file = self.out.path().join("gitconfig");
        fs::write(&file, text).expect("global config");
        ("GIT_CONFIG_GLOBAL", file.display().to_string())
    }

    /// Run the restack as the operator with `ambient` added to a minimal environment, the
    /// derived remote served by the local bare repository.
    pub(super) fn run(&self, ambient: &[(&str, String)]) -> Result<u8, Error> {
        self.launch(ambient, None)
    }

    /// Like `run`, with `parent` as `--onto-from`.
    pub(super) fn run_onto(&self, ambient: &[(&str, String)], parent: &str) -> Result<u8, Error> {
        self.launch_onto(ambient, None, (parent, &self.old), None)
    }

    /// Like `run`, with the pull request reporting `head` as its head.
    pub(super) fn run_at(&self, ambient: &[(&str, String)], head: &str) -> Result<u8, Error> {
        self.launch_onto(ambient, None, (&self.base, head), None)
    }

    /// Like `run`, with the derived remote sent to `base` (the local bare repository when
    /// `None`).
    pub(super) fn run_redirected(
        &self,
        ambient: &[(&str, String)],
        base: Option<&str>,
    ) -> Result<u8, Error> {
        self.launch(ambient, base.map(str::to_owned))
    }

    /// Like `run`, with `env` as the operator's complete environment, duplicates and all.
    pub(super) fn run_raw(&self, env: Vec<(OsString, OsString)>) -> Result<u8, Error> {
        let gh = self.hub(&self.old, "gho_fixture");
        let operator = OperatorGit {
            real: RealGit::with_env(env, Some(self.path())),
            target: self.bare().display().to_string(),
        };
        super::super::run(&gh, &link(), Some(&self.base), &operator)
    }

    fn launch(&self, ambient: &[(&str, String)], target: Option<String>) -> Result<u8, Error> {
        self.launch_onto(ambient, target, (&self.base, &self.old), None)
    }

    /// Like `run`, with `cwd` as the operator's directory instead of the work tree.
    pub(super) fn run_from(&self, cwd: &Path, ambient: &[(&str, String)]) -> Result<u8, Error> {
        let pair = (self.base.as_str(), self.old.as_str());
        self.launch_onto(ambient, None, pair, Some(cwd))
    }

    fn launch_onto(
        &self,
        ambient: &[(&str, String)],
        target: Option<String>,
        (parent, head): (&str, &str),
        cwd: Option<&Path>,
    ) -> Result<u8, Error> {
        let gh = self.hub(head, "gho_fixture");
        let mut env: Vec<(OsString, OsString)> = vec![
            ("PATH".into(), absolute_path()),
            ("HOME".into(), self.out.path().into()),
            ("GIT_CONFIG_GLOBAL".into(), "/dev/null".into()),
            ("GIT_TERMINAL_PROMPT".into(), "0".into()),
        ];
        for (name, value) in ambient {
            env.retain(|(have, _)| have != name);
            env.push((name.into(), value.into()));
        }
        let cwd = cwd.map_or_else(|| self.path(), Path::to_path_buf);
        let operator = OperatorGit {
            real: RealGit::with_env(env, Some(cwd)),
            target: target.unwrap_or_else(|| self.bare().display().to_string()),
        };
        super::super::run(&gh, &link(), Some(parent), &operator)
    }

    /// The program never ran, the run was refused naming `key`, and nothing moved.
    pub(super) fn assert_refused_unrun(&self, result: &Result<u8, Error>, key: &str) {
        assert!(
            !self.marker().exists(),
            "the tracked program ran: {result:?}"
        );
        match result {
            Err(Error::Refused(text)) => {
                assert!(
                    text.to_lowercase().contains(&key.to_lowercase()),
                    "{key} not named: {text}"
                );
            }
            other => panic!("expected a refusal naming {key}: {other:?}"),
        }
        self.assert_untouched();
        self.assert_not_pushed();
    }

    pub(super) fn assert_untouched(&self) {
        assert_eq!(self.head(), self.old, "branch moved");
        assert!(
            !self.path().join(".git/rebase-merge").exists(),
            "rebase left running"
        );
    }
}

/// Delegates to the production spawner. It only sends a network command to `target` (the local
/// bare repository, or another URL) instead of the derived remote. It sets no environment
/// variable and no config.
pub(super) struct OperatorGit {
    real: RealGit,
    target: String,
}

impl Git for OperatorGit {
    fn query(&self, query: Query) -> Result<Output, String> {
        self.real.query(query)
    }

    fn run(&self, place: Place<'_>, args: &[&str]) -> Result<Output, String> {
        retargeted(&self.real, place, args, Some(&self.target))
    }
}

/// `real` running `args` in `place`, a network command sent to `target` instead: the URL
/// operand and the remote the token header is scoped to, both.
pub(super) fn retargeted(
    real: &RealGit,
    place: Place<'_>,
    args: &[&str],
    target: Option<&str>,
) -> Result<Output, String> {
    let (Place::Network(remote), Some(target)) = (place, target) else {
        return real.run(place, args);
    };
    let moved = remote.with_url(target);
    let args: Vec<&str> = args
        .iter()
        .map(|arg| if *arg == remote.url { target } else { arg })
        .collect();
    real.run(Place::Network(&moved), &args)
}

/// The developer's PATH without relative or empty entries, which the restack refuses.
pub(super) fn absolute_path() -> OsString {
    let path = std::env::var_os("PATH").unwrap_or_default();
    let kept = std::env::split_paths(&path).filter(|entry| entry.is_absolute());
    std::env::join_paths(kept).expect("join PATH")
}

/// `dir` first, then the absolute developer PATH.
pub(super) fn path_with(dir: &str) -> (&'static str, String) {
    (
        "PATH",
        format!("{dir}:{}", absolute_path().to_string_lossy()),
    )
}

/// Tracked in the first PR commit: includes and shims that each write a marker outside the tree.
fn plant_tracked_files(path: &Path, out: &Path) -> Vec<&'static str> {
    let shim = |marker: &str| {
        format!(
            "#!/bin/sh\nprintf ran >> '{}'\nexit 1\n",
            out.join(marker).display()
        )
    };
    write(path, "tracked.gitconfig", "[core]\n\tsshCommand = ./prog\n");
    write(
        path,
        "tracked-home.gitconfig",
        "[core]\n\tsshCommand = $HOME/prog\n",
    );
    let absolute = format!("[core]\n\tsshCommand = {}/prog\n", path.display());
    write(path, "tracked-abs.gitconfig", &absolute);
    let shims = [
        ("shimssh/ssh", "marker"),
        ("shimgit/git", "marker"),
        ("execdir/git-upload-pack", "marker-network"),
    ];
    for (file, marker) in shims {
        let target = path.join(file);
        fs::create_dir_all(target.parent().expect("parent")).expect("shim directory");
        fs::write(&target, shim(marker)).expect("shim");
        fs::set_permissions(&target, fs::Permissions::from_mode(0o755)).expect("chmod");
    }
    let mut tracked = vec![
        "prog",
        "tracked.gitconfig",
        "tracked-home.gitconfig",
        "tracked-abs.gitconfig",
    ];
    tracked.extend(shims.map(|(file, _)| file));
    tracked
}

fn scratch(name: &str) -> Scratch {
    Scratch::new(&format!("operator-config-{name}")).expect("scratch folder")
}

fn write(path: &Path, name: &str, text: &str) {
    fs::write(path.join(name), text).expect("write file");
}

pub(super) fn commit(path: &Path, files: &[&str], message: &str) {
    let mut add = vec!["add"];
    add.extend_from_slice(files);
    assert!(git(path, &add));
    assert!(git(path, &["commit", "-qm", message]));
}

pub(super) fn rev(path: &Path) -> String {
    Repo(path.to_path_buf())
        .run(&["rev-parse", "HEAD"])
        .expect("rev")
        .text
        .trim()
        .to_owned()
}
