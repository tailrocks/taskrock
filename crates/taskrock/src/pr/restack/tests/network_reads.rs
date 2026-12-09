//! Round 8, decision 3 and Q5 (interrogate 7 finding 3): the network call reads no file of the
//! operator's repository, even when the fetch negotiates through the borrowed objects, and it
//! starts no background maintenance in the private repository.
#![cfg(unix)]

use std::{
    ffi::OsString,
    fs::{self, OpenOptions},
    io::Write as _,
    os::unix::fs::OpenOptionsExt as _,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use super::super::{Git as _, Place, RealGit, Remote, Token, rebase::fetch_args};
use super::http_remote::{DERIVED, Mode, Server, TOKEN};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, absolute_path, retargeted};
use super::real_git::git;

#[cfg(target_os = "macos")]
const O_NONBLOCK: i32 = 0x0004;
#[cfg(not(target_os = "macos"))]
const O_NONBLOCK: i32 = 0o4000;

/// The origin gets a commit the operator lacks, so the fetch must negotiate.
fn origin_ahead(fx: &Fixture) {
    let clone = fx.out.path().join("ahead");
    let (from, to) = (fx.bare().display().to_string(), clone.display().to_string());
    assert!(git(
        fx.out.path(),
        &["clone", "-q", "-b", "main", &from, &to]
    ));
    fs::write(clone.join("ahead"), "x\n").expect("ahead file");
    let id = ["-c", "user.name=A", "-c", "user.email=a@example.com"];
    assert!(git(&clone, &["add", "ahead"]));
    assert!(git(
        &clone,
        &[id[0], id[1], id[2], id[3], "commit", "-qm", "ahead"]
    ));
    assert!(git(&clone, &["push", "-q", "origin", "HEAD:main"]));
}

/// A `RealGit` for the fixture whose private repository exists (made by one private command),
/// with `TMPDIR=<out>/tmp`.
fn warmed(fx: &Fixture) -> (RealGit, PathBuf) {
    let tmp = fx.out.path().join("tmp");
    fs::create_dir_all(&tmp).expect("tmp");
    let env: Vec<(OsString, OsString)> = vec![
        ("PATH".into(), absolute_path()),
        ("HOME".into(), fx.out.path().into()),
        ("TMPDIR".into(), tmp.clone().into()),
    ];
    let real = RealGit::with_env(env, Some(fx.path()));
    let out = real.run(Place::Private, &["rev-parse", "--git-dir"]);
    assert!(out.is_ok_and(|out| out.success), "warm-up");
    (real, tmp)
}

/// Fetch the pull request through the network place, sent to `server`.
fn fetch(real: &RealGit, server: &Server) -> bool {
    let remote = Remote::new(DERIVED.to_owned(), Token::parse(TOKEN).expect("token"));
    let args = fetch_args(&remote.url, "main", "feat/child");
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let result = retargeted(real, Place::Network(&remote), &args, Some(&server.url()));
    eprintln!("ROW   fetch: {result:?}");
    result.is_ok_and(|out| out.success)
}

/// A FIFO at `path` that serves `text` to every reader and counts how often it was opened.
struct Fifo {
    opens: Arc<AtomicUsize>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Fifo {
    fn arm(path: &Path, text: Vec<u8>) -> Self {
        fs::remove_file(path).expect("remove the file");
        let made = Command::new("mkfifo").arg(path).status().expect("mkfifo");
        assert!(made.success(), "mkfifo");
        let (opens, stop) = (
            Arc::new(AtomicUsize::new(0)),
            Arc::new(AtomicBool::new(false)),
        );
        let (opens2, stop2, path) = (Arc::clone(&opens), Arc::clone(&stop), path.to_path_buf());
        let thread = thread::spawn(move || {
            while !stop2.load(Ordering::Relaxed) {
                let writer = OpenOptions::new()
                    .write(true)
                    .custom_flags(O_NONBLOCK)
                    .open(&path);
                if let Ok(mut file) = writer {
                    opens2.fetch_add(1, Ordering::Relaxed);
                    file.write_all(&text).ok();
                    drop(file);
                    thread::sleep(Duration::from_millis(20));
                } else {
                    thread::sleep(Duration::from_millis(1));
                }
            }
        });
        Self {
            opens,
            stop,
            thread: Some(thread),
        }
    }

    /// How often it was opened since the last call.
    fn take(&self) -> usize {
        self.opens.swap(0, Ordering::Relaxed)
    }
}

impl Drop for Fifo {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.join().ok();
        }
    }
}

/// N1: once the roots and the private repository exist, the fetch opens no operator config.
#[test]
fn n1_the_fetch_reads_no_operator_config() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    origin_ahead(&fx);
    let server = Server::start(fx.out.path(), Mode::Open);
    let (real, _) = warmed(&fx);
    let config = fx.path().join(".git/config");
    let text = fs::read(&config).expect("config");
    let fifo = Fifo::arm(&config, text.clone());
    let git_dir = fx.path().join(".git");
    let control = Command::new("git")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .arg(format!("--git-dir={}", git_dir.display()))
        .args(["for-each-ref", "--count=1"])
        .output();
    assert!(
        fifo.take() > 0,
        "control: the FIFO saw no reader: {control:?}"
    );
    let fetched = fetch(&real, &server);
    let opens = fifo.take();
    drop(fifo);
    fs::remove_file(&config).expect("remove the FIFO");
    fs::write(&config, text).expect("restore the config");
    eprintln!("ROW N1 fetched={fetched} operator config opened {opens} times");
    assert!(fetched && opens == 0, "fetched={fetched}, opens={opens}");
}

/// The `objects` directory of the private repository under `tmp`.
fn private_objects(tmp: &Path) -> PathBuf {
    let dir = fs::read_dir(tmp)
        .expect("tmp")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|path| path.to_string_lossy().contains("restack-private"))
        .expect("the private repository");
    dir.join("repo/.git/objects")
}

/// Q5: a fetch that downloads objects starts no `git maintenance run --auto` in the private
/// repository. Git starts it through its exec path, so no `PATH` shim sees it, and it exits in
/// milliseconds. Its one trace is `objects/maintenance.lock`, made and removed: with every
/// loose-object directory made first, only that lock changes the time of `objects`.
#[test]
fn q5_the_fetch_starts_no_background_maintenance() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    origin_ahead(&fx);
    let server = Server::start(fx.out.path(), Mode::Open);
    let (real, tmp) = warmed(&fx);
    let objects = private_objects(&tmp);
    for byte in 0..=255_u8 {
        fs::create_dir_all(objects.join(format!("{byte:02x}"))).expect("object directory");
    }
    let time = || {
        fs::metadata(&objects)
            .and_then(|m| m.modified())
            .expect("mtime")
    };
    let before = time();
    let fetched = fetch(&real, &server);
    thread::sleep(Duration::from_secs(1));
    let touched = time() != before;
    eprintln!("ROW Q5 fetched={fetched} objects/ touched by maintenance={touched}");
    assert!(fetched && !touched, "fetched={fetched}, touched={touched}");
}
