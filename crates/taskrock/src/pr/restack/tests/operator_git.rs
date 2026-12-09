//! Fixtures for the operator-config tests: a repository whose pull request tracks a program,
//! the operator's environment, and a local bare origin. The test double only rewrites the
//! `origin` operand. Every environment and working-directory decision belongs to `RealGit`.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    io::{Read, Write},
    net::TcpListener,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread::JoinHandle,
    time::Duration,
};

use crate::{error::Error, gh::FakeGh, scratch::Scratch};

use super::super::{Git, Output, RealGit};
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
        write(
            &path,
            "tracked.gitconfig",
            "[core]\n\tsshCommand = ./prog\n",
        );
        let mut tracked = vec!["prog", "tracked.gitconfig"];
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

    /// Run the restack as the operator with `ambient` added to a minimal environment.
    pub(super) fn run(
        &self,
        ambient: &[(&str, String)],
        serve_origin_locally: bool,
    ) -> Result<u8, Error> {
        let response = include_str!("../../../../fixtures/pull-restack-open.json")
            .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{}\"", self.old));
        let gh = FakeGh::new().ok("pulls/5", &response);
        let mut env: Vec<(OsString, OsString)> = vec![
            ("PATH".into(), std::env::var_os("PATH").unwrap_or_default()),
            ("HOME".into(), self.out.path().into()),
            ("GIT_CONFIG_GLOBAL".into(), "/dev/null".into()),
            ("GIT_TERMINAL_PROMPT".into(), "0".into()),
        ];
        for (name, value) in ambient {
            env.retain(|(have, _)| have != name);
            env.push((name.into(), value.into()));
        }
        let operator = OperatorGit {
            real: RealGit::with_env(env, Some(self.path())),
            root: self.path(),
            bare: serve_origin_locally.then(|| self.bare()),
        };
        super::super::run(&gh, &link(), Some(&self.base), &operator)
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

    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        let args: Vec<OsString> = args
            .iter()
            .map(|arg| match (&self.bare, arg == "origin") {
                (Some(bare), true) => bare.clone().into_os_string(),
                _ => arg.clone(),
            })
            .collect();
        self.real.network_os(git_dir, &args)
    }
}

/// A proxy that answers every request `407`, which makes Git ask its credential helper.
pub(super) struct Proxy {
    port: u16,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Proxy {
    pub(super) fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind proxy");
        listener.set_nonblocking(true).expect("nonblocking");
        let port = listener.local_addr().expect("address").port();
        let stop = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stop);
        let thread = std::thread::spawn(move || {
            while !flag.load(Ordering::Relaxed) {
                let Ok((mut stream, _)) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(10));
                    continue;
                };
                stream.set_nonblocking(false).ok();
                stream
                    .set_read_timeout(Some(Duration::from_millis(500)))
                    .ok();
                stream.read(&mut [0; 4096]).map(drop).ok();
                stream
                    .write_all(
                        b"HTTP/1.1 407 Proxy Authentication Required\r\n\
                          Proxy-Authenticate: Basic realm=\"t\"\r\nContent-Length: 0\r\n\
                          Connection: close\r\n\r\n",
                    )
                    .ok();
            }
        });
        Self {
            port,
            stop,
            thread: Some(thread),
        }
    }

    pub(super) fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
}

impl Drop for Proxy {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.join().ok();
        }
    }
}

fn scratch(name: &str) -> Scratch {
    Scratch::new(&format!("operator-config-{name}")).expect("scratch folder")
}

fn write(path: &Path, name: &str, text: &str) {
    fs::write(path.join(name), text).expect("write file");
}

fn commit(path: &Path, files: &[&str], message: &str) {
    let mut add = vec!["add"];
    add.extend_from_slice(files);
    assert!(git(path, &add));
    assert!(git(path, &["commit", "-qm", message]));
}

fn rev(path: &Path) -> String {
    Repo(path.to_path_buf())
        .run(&["rev-parse", "HEAD"])
        .expect("rev")
        .text
        .trim()
        .to_owned()
}
