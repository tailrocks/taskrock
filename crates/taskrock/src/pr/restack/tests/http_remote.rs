//! Round 7: a local smart-HTTP origin (`git http-backend` behind a minimal HTTP/1.1 server) that
//! logs every request and its `Authorization`, and the run that reaches it. The test double only
//! rewrites the derived URL operand of a network command to this server; it sets no variable and
//! no config.
#![cfg(unix)]

use std::{
    ffi::OsString,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::JoinHandle,
    time::Duration,
};

use crate::{error::Error, gh::FakeGh};

use super::super::{Git, Output, Place, Query, RealGit};
use super::operator_git::{Fixture, absolute_path, retargeted};
use super::support::link;

/// The URL restack derives from the pull request link `o/r#5`.
pub(super) const DERIVED: &str = "https://github.com/o/r.git";
/// The token the fake `gh auth token` prints, and the operator's `GH_TOKEN`.
pub(super) const TOKEN: &str = "gho_restack0test0token";
/// `Basic base64("x-access-token:" + TOKEN)`.
pub(super) const BASIC: &str = "Basic eC1hY2Nlc3MtdG9rZW46Z2hvX3Jlc3RhY2swdGVzdDB0b2tlbg==";

/// How the server answers.
#[derive(Debug, Clone)]
pub(super) enum Mode {
    /// Serve every request.
    Open,
    /// `401 Basic` unless the request carries [`BASIC`].
    Challenge,
    /// `302` to the same path under this base URL.
    Redirect(String),
}

/// One request: method, target, and its `Authorization` (or `-`).
pub(super) type Request = String;

pub(super) struct Server {
    port: u16,
    log: Arc<Mutex<Vec<Request>>>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Server {
    /// A server for the bare repositories under `root` (the fixture's `origin.git`).
    pub(super) fn start(root: &Path, mode: Mode) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        listener.set_nonblocking(true).expect("nonblocking");
        let port = listener.local_addr().expect("address").port();
        let (log, stop) = (
            Arc::new(Mutex::new(Vec::new())),
            Arc::new(AtomicBool::new(false)),
        );
        let (log2, stop2, root) = (Arc::clone(&log), Arc::clone(&stop), root.to_path_buf());
        let thread = std::thread::spawn(move || {
            while !stop2.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, _)) => serve(stream, &root, &mode, &log2),
                    Err(_) => std::thread::sleep(Duration::from_millis(5)),
                }
            }
        });
        Self {
            port,
            log,
            stop,
            thread: Some(thread),
        }
    }

    /// The origin's URL on this server.
    pub(super) fn url(&self) -> String {
        format!("http://127.0.0.1:{}/origin.git", self.port)
    }

    pub(super) fn requests(&self) -> Vec<Request> {
        self.log.lock().expect("log").clone()
    }

    /// A push reached the origin.
    pub(super) fn pushed(&self) -> bool {
        self.requests()
            .iter()
            .any(|r| r.contains("git-receive-pack"))
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            thread.join().ok();
        }
    }
}

fn serve(mut stream: TcpStream, root: &Path, mode: &Mode, log: &Mutex<Vec<Request>>) {
    stream.set_nonblocking(false).ok();
    stream.set_read_timeout(Some(Duration::from_secs(20))).ok();
    let Some((method, target, headers, body)) = read_request(&stream) else {
        return;
    };
    let header = |name: &str| {
        headers
            .iter()
            .find(|(have, _)| have == name)
            .map_or(String::new(), |(_, value)| value.clone())
    };
    let auth = header("authorization");
    let shown = if auth.is_empty() { "-" } else { auth.as_str() };
    log.lock()
        .expect("log")
        .push(format!("{method} {target} auth={shown}"));
    let reply = match mode {
        Mode::Redirect(base) => {
            let path = target.strip_prefix("/origin.git").unwrap_or(&target);
            format!("HTTP/1.1 302 Found\r\nLocation: {base}{path}\r\nContent-Length: 0\r\n\r\n")
                .into_bytes()
        }
        Mode::Challenge if auth != BASIC => b"HTTP/1.1 401 Unauthorized\r\n\
            WWW-Authenticate: Basic realm=\"t\"\r\nContent-Length: 0\r\n\r\n"
            .to_vec(),
        _ => backend(root, &method, &target, &header, &body),
    };
    stream.write_all(&reply).ok();
}

type Parsed = (String, String, Vec<(String, String)>, Vec<u8>);

fn read_request(stream: &TcpStream) -> Option<Parsed> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let (method, target) = (parts.next()?.to_owned(), parts.next()?.to_owned());
    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        headers.push((name.trim().to_ascii_lowercase(), value.trim().to_owned()));
    }
    let find = |name: &str| {
        headers
            .iter()
            .find(|(have, _)| have == name)
            .map(|(_, v)| v.clone())
    };
    let mut body = Vec::new();
    if let Some(length) = find("content-length") {
        body.resize(length.parse().ok()?, 0);
        reader.read_exact(&mut body).ok()?;
    } else if find("transfer-encoding").is_some_and(|v| v.contains("chunked")) {
        loop {
            let mut size = String::new();
            reader.read_line(&mut size).ok()?;
            let size = usize::from_str_radix(size.trim(), 16).ok()?;
            let mut chunk = vec![0; size + 2];
            reader.read_exact(&mut chunk).ok()?;
            if size == 0 {
                break;
            }
            body.extend_from_slice(&chunk[..size]);
        }
    }
    Some((method, target, headers, body))
}

fn backend(
    root: &Path,
    method: &str,
    target: &str,
    header: &dyn Fn(&str) -> String,
    body: &[u8],
) -> Vec<u8> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let child = Command::new("git")
        .arg("http-backend")
        .env_clear()
        .env("PATH", absolute_path())
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_PROJECT_ROOT", root)
        .env("GIT_HTTP_EXPORT_ALL", "1")
        .env("REMOTE_USER", "t")
        .env("REMOTE_ADDR", "127.0.0.1")
        .env("REQUEST_METHOD", method)
        .env("PATH_INFO", path)
        .env("QUERY_STRING", query)
        .env("CONTENT_TYPE", header("content-type"))
        .env("CONTENT_LENGTH", body.len().to_string())
        .env("HTTP_CONTENT_ENCODING", header("content-encoding"))
        .env("HTTP_GIT_PROTOCOL", header("git-protocol"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return b"HTTP/1.1 500 x\r\nContent-Length: 0\r\n\r\n".to_vec();
    };
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(body).ok();
    }
    let out = child
        .wait_with_output()
        .map_or_else(|_| Vec::new(), |o| o.stdout);
    let split = out
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map_or(out.len(), |at| at + 4);
    let (head, rest) = out.split_at(split);
    let head = String::from_utf8_lossy(head);
    let mut status = "200 OK".to_owned();
    let mut reply = String::new();
    for line in head.lines().filter(|line| !line.is_empty()) {
        match line.strip_prefix("Status:") {
            Some(code) => status = code.trim().to_owned(),
            None => reply.extend([line, "\r\n"]),
        }
    }
    let mut bytes = format!(
        "HTTP/1.1 {status}\r\n{reply}Content-Length: {}\r\nConnection: close\r\n\r\n",
        rest.len()
    )
    .into_bytes();
    bytes.extend_from_slice(rest);
    bytes
}

/// Delegates to the production spawner and rewrites only the derived URL operand of a network
/// command to `target`.
pub(super) struct HttpGit {
    pub(super) real: RealGit,
    pub(super) target: Option<String>,
}

impl Git for HttpGit {
    fn query(&self, query: Query) -> Result<Output, String> {
        self.real.query(query)
    }

    fn run(&self, place: Place<'_>, args: &[&str]) -> Result<Output, String> {
        retargeted(&self.real, place, args, self.target.as_deref())
    }
}

/// One round-7 run.
pub(super) struct Run<'a> {
    pub(super) ambient: Vec<(&'static str, String)>,
    pub(super) server: Option<&'a Server>,
    pub(super) cwd: Option<PathBuf>,
    pub(super) parent: Option<String>,
    pub(super) token: &'a str,
    /// Variables of the minimal environment to leave out.
    pub(super) without: Vec<&'static str>,
}

impl Default for Run<'_> {
    fn default() -> Self {
        Self {
            ambient: Vec::new(),
            server: None,
            cwd: None,
            parent: None,
            token: TOKEN,
            without: Vec::new(),
        }
    }
}

impl Run<'_> {
    /// Restack `fx` as the operator: a minimal environment plus `ambient`, `gh` answering the
    /// pull request and `auth token`.
    pub(super) fn go(&self, fx: &Fixture) -> Result<u8, Error> {
        if let Some(server) = self.server {
            server.log.lock().expect("log").clear();
        }
        let response = include_str!("../../../../fixtures/pull-restack-open.json").replace(
            "\"sha\":\"2222222222222222222222222222222222222222\"",
            &format!("\"sha\":\"{}\"", fx.old),
        );
        let gh = FakeGh::new()
            .ok("pulls/5", &response)
            .ok("auth token", &format!("{}\n", self.token));
        let mut env: Vec<(OsString, OsString)> = vec![
            ("PATH".into(), absolute_path()),
            ("HOME".into(), fx.out.path().into()),
            ("GIT_CONFIG_GLOBAL".into(), "/dev/null".into()),
            ("GIT_TERMINAL_PROMPT".into(), "0".into()),
            ("GH_TOKEN".into(), TOKEN.into()),
        ];
        for (name, value) in &self.ambient {
            env.retain(|(have, _)| have != name);
            env.push((name.into(), value.into()));
        }
        env.retain(|(name, _)| !self.without.iter().any(|without| name == *without));
        let cwd = self.cwd.clone().unwrap_or_else(|| fx.path());
        let git = HttpGit {
            real: RealGit::with_env(env, Some(cwd)),
            target: self.server.map(Server::url),
        };
        let parent = self.parent.clone().unwrap_or_else(|| fx.base.clone());
        super::super::run(&gh, &link(), Some(&parent), &git)
    }
}

/// Served: `Ok(0)`, the origin holds a restacked head by `email`, pushed through `server` with
/// the token on every request.
pub(super) fn served_by(
    fx: &Fixture,
    server: &Server,
    result: &Result<u8, Error>,
    email: &str,
) -> Result<(), String> {
    let requests = server.requests();
    let committer = super::wrappers::pushed_by(fx, email);
    let unauthorized: Vec<&Request> = requests.iter().filter(|r| !r.ends_with(BASIC)).collect();
    if matches!(result, Ok(0)) && committer.is_ok() && server.pushed() && unauthorized.is_empty() {
        Ok(())
    } else {
        Err(format!(
            "result={result:?} committer={committer:?} without token={unauthorized:?}"
        ))
    }
}
