//! Fixtures for the operator-config tests: a repository whose pull request tracks a program,
//! the operator's environment, and a local bare origin. The test double only rewrites the
//! `origin` operand (or adds `url.<base>.insteadOf`). Every environment and working-directory decision belongs to `RealGit`.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use crate::{error::Error, gh::FakeGh, scratch::Scratch};

use super::super::{Git, Output, ProgramValue, RealGit};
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
    base: String,
    origin: String,
    pub(super) old: String,
}

impl Fixture {
    pub(super) fn new(prog_body: &str, attributes: &str, origin: &str) -> Self {
        let (repo, out) = (scratch("repo"), scratch("out"));
        let path = repo.path().to_path_buf();
        let origin_dir = out.path().join("origin.git");
        let marker = out.path().join("marker");
        assert!(git(&path, &["init", "-q", "-b", "main"]));
        assert!(git(&path, &["config", "user.email", "t@example.com"]));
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
        assert!(git(
            &path,
            &[
                "push",
                "-q",
                bare_text,
                "main:main",
                "feat/child:feat/child"
            ]
        ));
        assert!(git(&path, &["checkout", "-q", "feat/child"]));
        assert!(git(&path, &["remote", "add", "origin", origin]));
        fs::copy(path.join("prog"), out.path().join("prog")).expect("absolute copy");
        Self {
            repo,
            out,
            base: parent,
            origin: origin.to_owned(),
            old,
        }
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

    /// An operator `ssh` that serves fetch and push from the local bare repository,
    /// written to `<out>/<dir>/<name>`.
    pub(super) fn ssh_wrapper(&self, dir: &str, name: &str) -> PathBuf {
        let folder = self.out.path().join(dir);
        fs::create_dir_all(&folder).expect("wrapper directory");
        let wrapper = folder.join(name);
        let (marker, bare) = (self.marker(), self.bare());
        let body = format!(
            "#!/bin/sh\nfor last; do :; done\nprintf '%s\\n' \"$last\" >> '{marker}'\n\
             case \"$last\" in\n git-upload-pack*) exec git upload-pack '{bare}';;\n \
             git-receive-pack*) exec git receive-pack '{bare}';;\nesac\nexit 1\n",
            marker = marker.display(),
            bare = bare.display()
        );
        fs::write(&wrapper, body).expect("wrapper");
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).expect("chmod");
        wrapper
    }

    /// Run the restack as the operator with `ambient` added to a minimal environment.
    pub(super) fn run(
        &self,
        ambient: &[(&str, String)],
        serve_origin_locally: bool,
    ) -> Result<u8, Error> {
        let bare = serve_origin_locally.then(|| self.bare());
        self.launch(ambient, bare, None, self.path())
    }

    /// Like `run`, served by the operator's own ssh settings, with `parent` as `--onto-from`.
    pub(super) fn run_onto(&self, ambient: &[(&str, String)], parent: &str) -> Result<u8, Error> {
        self.launch_onto(ambient, None, None, self.path(), parent)
    }

    /// Like `run`, but `origin` stays a remote name and `url.<base>.insteadOf` sends it to `base`
    /// (the local bare repository when `None`), so the remote's own settings apply.
    pub(super) fn run_redirected(
        &self,
        ambient: &[(&str, String)],
        base: Option<&str>,
    ) -> Result<u8, Error> {
        let base = base.map_or_else(|| self.bare().display().to_string(), str::to_owned);
        let redirect = format!("url.{base}.insteadOf={}", self.origin);
        self.launch(ambient, None, Some(redirect), self.path())
    }

    /// Like `run`, but the spawner believes the work tree is `work_tree`, as `RealGit::inherited`
    /// does when the process runs from a directory that holds a `.git` entry of its own.
    pub(super) fn run_from(&self, work_tree: PathBuf) -> Result<u8, Error> {
        self.launch(&[], None, None, work_tree)
    }

    /// Like `run`, with `env` as the operator's complete environment, duplicates and all.
    pub(super) fn run_raw(&self, env: Vec<(OsString, OsString)>) -> Result<u8, Error> {
        let response = include_str!("../../../../fixtures/pull-restack-open.json")
            .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{}\"", self.old));
        let gh = FakeGh::new().ok("pulls/5", &response);
        let operator = OperatorGit {
            real: RealGit::with_env(env, Some(self.path())),
            root: self.path(),
            bare: None,
            redirect: None,
        };
        super::super::run(&gh, &link(), Some(&self.base), &operator)
    }

    fn launch(
        &self,
        ambient: &[(&str, String)],
        bare: Option<PathBuf>,
        redirect: Option<String>,
        work_tree: PathBuf,
    ) -> Result<u8, Error> {
        self.launch_onto(ambient, bare, redirect, work_tree, &self.base)
    }

    fn launch_onto(
        &self,
        ambient: &[(&str, String)],
        bare: Option<PathBuf>,
        redirect: Option<String>,
        work_tree: PathBuf,
        parent: &str,
    ) -> Result<u8, Error> {
        let response = include_str!("../../../../fixtures/pull-restack-open.json")
            .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{}\"", self.old));
        let gh = FakeGh::new().ok("pulls/5", &response);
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
        let operator = OperatorGit {
            real: RealGit::with_env(env, Some(work_tree)),
            root: self.path(),
            bare,
            redirect,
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

/// Delegates to the production spawner. It adds `-C <root>` to the commands that run in the
/// work tree (the CLI runs inside it) and rewrites the `origin` operand of a network command
/// to the local bare repository when asked. It sets no environment variable.
pub(super) struct OperatorGit {
    real: RealGit,
    root: PathBuf,
    bare: Option<PathBuf>,
    redirect: Option<String>,
}

impl OperatorGit {
    fn rooted(&self, args: &[OsString]) -> Vec<OsString> {
        let mut rooted = vec![OsString::from("-C"), self.root.clone().into_os_string()];
        rooted.extend_from_slice(args);
        rooted
    }
}

impl Git for OperatorGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.real.run_os(&self.rooted(args))
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.real.run_os_bytes(&self.rooted(args))
    }

    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.real.operator_os(&self.rooted(args))
    }

    fn check_network(&self, root: &Path) -> Result<(), String> {
        self.real.check_network(root)
    }

    fn work_tree(&self) -> Option<PathBuf> {
        self.real.work_tree()
    }

    fn check_program(&self, value: &str, how: ProgramValue) -> Result<(), String> {
        self.real.check_program(value, how)
    }

    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let mut with_redirect: Vec<OsString> = self
            .redirect
            .iter()
            .flat_map(|setting| ["-c".into(), setting.into()])
            .collect();
        let args: Vec<OsString> = args
            .iter()
            .map(|arg| match (&self.bare, arg == "origin") {
                (Some(bare), true) => bare.clone().into_os_string(),
                _ => arg.clone(),
            })
            .collect();
        with_redirect.extend(args);
        self.real.network_os(git_dir, &with_redirect)
    }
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
