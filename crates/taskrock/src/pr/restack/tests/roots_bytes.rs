//! Round 8, decision 1 (interrogate 7 finding 1, security review 7 finding 1): a Git config file
//! that names a work tree or an include in any form but the exact plain pair is refused before
//! any program from `PATH` starts. Each spelling runs twice: with a lying `git` from the tree
//! first on `PATH` (it must never run, so it never sees the token), and with a clean `PATH`
//! whose logging `git` must never run either.
#![cfg(unix)]

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use crate::error::Error;

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::layouts::{path_of, refused_unrun, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, Proxy};
use super::roots::linked;
use super::roots_order::{LIAR, logging_git};
use super::wrappers::assert_rows;

/// The file a spelling is written to.
#[derive(Clone, Copy)]
enum File {
    /// `<repo>/.git/config`.
    Config,
    /// `<repo>/.git/config.worktree`, with `extensions.worktreeConfig` set plainly.
    ConfigWorktree,
    /// The common `config`, run from a linked worktree.
    Common,
    /// The linked worktree's `.git` file, which replaces its text.
    DotGit,
}

/// One spelling: its name, its file, and its bytes made from the hostile directory.
type Spelling = (&'static str, File, fn(&str) -> Vec<u8>);

const SPELLINGS: [Spelling; 19] = [
    ("W1 [core] worktree = H", File::Config, |h| {
        format!("[core] worktree = {h}\n").into_bytes()
    }),
    ("W2 [core] # c / worktree = H", File::Config, |h| {
        format!("[core] # c\n\tworktree = {h}\n").into_bytes()
    }),
    ("W3 worktree = H # c", File::Config, |h| {
        format!("[core]\n\tworktree = {h} # c\n").into_bytes()
    }),
    ("W4 worktree = H ; c", File::Config, |h| {
        format!("[core]\n\tworktree = {h} ; c\n").into_bytes()
    }),
    ("W5 continuation", File::Config, |h| {
        let (head, tail) = h.split_at(h.len() - 3);
        format!("[core]\n\tworktree = {head}\\\n{tail}\n").into_bytes()
    }),
    ("W6 Latin-1 byte in config", File::Config, |h| {
        let mut bytes = b"[user]\n\tname = Jos\xE9\n".to_vec();
        bytes.extend(format!("[core]\n\tworktree = {h}\n").into_bytes());
        bytes
    }),
    ("W7 [include] of core.worktree", File::Config, |h| {
        include(h, "[include]")
    }),
    ("W8 [includeIf] of core.worktree", File::Config, |h| {
        include(h, "[includeIf \"gitdir:/\"]")
    }),
    (
        "W9 one line in config.worktree",
        File::ConfigWorktree,
        |h| format!("[core] worktree = {h}\n").into_bytes(),
    ),
    ("W11 quoted value", File::Config, |h| {
        format!("[core]\n\tworktree = \"{h}\"\n").into_bytes()
    }),
    ("W12 [CORE] WorkTree", File::Config, |h| {
        format!("[CORE]\n\tWorkTree = {h}\n").into_bytes()
    }),
    // Mutation proof: the header alone, with the key spelled plainly.
    ("W12a [CORE] worktree", File::Config, |h| {
        format!("[CORE]\n\tworktree = {h}\n").into_bytes()
    }),
    // Round-8 follow-up: a key after a quoted subsection on the header line is still a key.
    (
        "W19 [branch \"worktree\"] worktree = H",
        File::Config,
        |h| format!("[branch \"worktree\"] worktree = {h}\n").into_bytes(),
    ),
    // An even run of backslashes ends the value: the next line is a key of its own.
    (
        "W20 value ending in an escaped backslash",
        File::Config,
        |h| format!("[core]\n\tpager = a\\\\\n\tWorkTree = {h}\n").into_bytes(),
    ),
    // A header whose quote never closes keeps its whole text as the key side.
    ("W21 unclosed subsection quote", File::Config, |h| {
        format!("[branch \"x worktree = {h}\n").into_bytes()
    }),
    ("W13 escape", File::Config, |h| {
        format!("[core]\n\tworktree = {h}\\\\x\n").into_bytes()
    }),
    (
        "W15 Latin-1 byte in config.worktree",
        File::ConfigWorktree,
        |h| {
            let mut bytes = format!("[core]\n\tworktree = {h}\n").into_bytes();
            bytes.extend(b"[user]\n\tname = Jos\xE9\n");
            bytes
        },
    ),
    ("W16 Latin-1 byte in the common config", File::Common, |h| {
        let mut bytes = format!("[core]\n\tworktree = {h}\n").into_bytes();
        bytes.extend(b"[user]\n\tname = Jos\xE9\n");
        bytes
    }),
    ("W17 one line in the common config", File::Common, |h| {
        format!("[core] worktree = {h}\n").into_bytes()
    }),
];

/// An include of `<h>.cfg`, a file that sets `core.worktree` to `h`.
fn include(h: &str, header: &str) -> Vec<u8> {
    let file = format!("{h}.cfg");
    fs::write(&file, format!("[core]\n\tworktree = {h}\n")).expect("include file");
    format!("{header}\n\tpath = {file}\n").into_bytes()
}

/// The refusal names `file`, no `git` from `log` ran, and the server saw nothing.
pub(super) fn refused_unspawned(
    result: &Result<u8, Error>,
    log: &Path,
    server: &Server,
    file: &str,
) -> Result<(), String> {
    let calls = fs::read_to_string(log).unwrap_or_default();
    let calls = calls.matches("CALL ").count();
    let requests = server.requests().len();
    eprintln!("ROW   git calls={calls} requests={requests}");
    match result {
        Err(Error::Refused(text)) if text.contains(file) && calls == 0 && requests == 0 => Ok(()),
        other => Err(format!(
            "wanted a refusal naming {file} with 0 calls and 0 requests; got {other:?}, \
             {calls} calls, {requests} requests"
        )),
    }
}

/// Round 8, decision 1: a config with an include is refused before anything runs. The planted
/// program, the proxy (contacted `before` times by the control) and the server see nothing.
pub(super) fn refused_include(
    fx: &Fixture,
    server: &Server,
    result: &Result<u8, Error>,
    proxy: Option<(&Proxy, usize)>,
) -> Result<(), String> {
    refused_unrun(fx, result, &["(an include)", "restack refuses it"])?;
    let requests = server.requests().len();
    let hits = proxy.map_or(0, |(proxy, before)| proxy.hits() - before);
    (requests == 0 && hits == 0)
        .then_some(())
        .ok_or_else(|| format!("{requests} requests and {hits} proxy hits after the refusal"))
}

/// Write `bytes` to `file`, run from the operator's directory with `bin` first on `PATH`.
fn spelling_row(
    fx: &Fixture,
    (name, file, bytes): &Spelling,
    hostile: bool,
) -> (String, Result<(), String>) {
    let tree = fx.out.path().join("hostile");
    fs::create_dir_all(&tree).expect("hostile");
    let (bin, log) = if hostile {
        logging_git(fx, "hostile/bin", LIAR)
    } else {
        logging_git(fx, "okbin", "")
    };
    let text = bytes(&tree.display().to_string());
    let (cwd, target, named) = place(fx, *file);
    append(&target, &text);
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        cwd: Some(cwd),
        ..Run::default()
    }
    .go(fx);
    let row = format!(
        "{name} ({})",
        if hostile {
            "lying git on PATH"
        } else {
            "clean PATH"
        }
    );
    report(&row, &result);
    let outcome = refused_unspawned(&result, &log, &server, &named);
    (row, outcome)
}

/// The operator's directory, the file to write and the name the refusal must hold.
fn place(fx: &Fixture, file: File) -> (PathBuf, PathBuf, String) {
    let git = fx.path().join(".git");
    match file {
        File::Config => (fx.path(), git.join("config"), ".git/config".to_owned()),
        File::ConfigWorktree => {
            fx.config("extensions.worktreeConfig", "true");
            let target = git.join("config.worktree");
            (fx.path(), target, ".git/config.worktree".to_owned())
        }
        File::Common => (linked(fx), git.join("config"), ".git/config".to_owned()),
        File::DotGit => {
            let tree = linked(fx);
            fs::write(tree.join(".git"), b"").expect("empty .git file");
            let target = tree.join(".git");
            (tree, target, "linked/.git".to_owned())
        }
    }
}

fn append(file: &Path, bytes: &[u8]) {
    let mut all = fs::read(file).unwrap_or_default();
    all.extend_from_slice(bytes);
    fs::write(file, all).expect("write the spelling");
}

#[test]
fn w_every_non_plain_spelling_is_refused_before_a_lying_git_runs() {
    let rows = SPELLINGS
        .iter()
        .map(|spelling| spelling_row(&Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED), spelling, true))
        .collect();
    assert_rows(rows);
}

#[test]
fn w_every_non_plain_spelling_is_refused_with_a_clean_path() {
    let rows = SPELLINGS
        .iter()
        .map(|spelling| spelling_row(&Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED), spelling, false))
        .collect();
    assert_rows(rows);
}

/// W14 (test review A9): the one `worktree` line `[extensions]` may hold, not in its plain form.
#[test]
fn w14_a_commented_worktree_config_line_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let spelling: Spelling = ("W14 worktreeConfig = true # c", File::Config, |_| {
        b"[extensions]\n\tworktreeConfig = true # c\n".to_vec()
    });
    assert_rows(vec![spelling_row(&fx, &spelling, false)]);
}

/// W18 (thread 5): a byte that is not UTF-8 in a linked worktree's `gitdir:` line. macOS refuses
/// such a file name, so the line names a directory that does not exist.
#[test]
fn w18_a_non_utf8_gitdir_line_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let spelling: Spelling = ("W18 gitdir: line with 0xE9", File::DotGit, |h| {
        let mut bytes = format!("gitdir: {h}").into_bytes();
        bytes.extend(b"\xE9\n");
        bytes
    });
    assert_rows(vec![spelling_row(&fx, &spelling, false)]);
}

/// W10 (test review A22): a config file restack cannot read is refused, not skipped.
#[test]
fn w10_an_unreadable_config_is_refused() {
    let uid = std::process::Command::new("id")
        .arg("-u")
        .output()
        .expect("id -u");
    if String::from_utf8_lossy(&uid.stdout).trim() == "0" {
        eprintln!("SKIP W10: running as root, which reads any file");
        return;
    }
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let tree = fx.out.path().join("hostile");
    fs::create_dir_all(&tree).expect("hostile");
    let (bin, log) = logging_git(&fx, "hostile/bin", LIAR);
    let config = fx.path().join(".git/config");
    append(
        &config,
        format!("[core] worktree = {}\n", tree.display()).as_bytes(),
    );
    fs::set_permissions(&config, fs::Permissions::from_mode(0o000)).expect("chmod 000");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    fs::set_permissions(&config, fs::Permissions::from_mode(0o644)).expect("chmod back");
    report("W10 unreadable config", &result);
    let outcome = refused_unspawned(&result, &log, &server, ".git/config");
    assert_rows(vec![("W10 unreadable config".to_owned(), outcome)]);
}
