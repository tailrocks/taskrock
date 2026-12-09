//! The spellings of round 9's hostile-config tests: ways a repository's config names a work tree,
//! a bare repository or an include. Each one is shown live (or as a decoy, or as unreadable) with
//! plain Git before a test runs restack against it.
#![cfg(unix)]

use std::{
    fs,
    path::{Path, PathBuf},
};

use super::http_remote::DERIVED;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::isolated;
use super::roots::linked;

/// The file a spelling is written to.
#[derive(Clone, Copy)]
pub(super) enum File {
    /// `<repo>/.git/config`.
    Config,
    /// `<repo>/.git/config.worktree`, with `extensions.worktreeConfig` set plainly.
    ConfigWorktree,
    /// The common `config`, run from a linked worktree.
    Common,
}

/// What plain Git makes of the spelling.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Live {
    /// `rev-parse --show-toplevel` prints the hostile directory.
    Worktree,
    /// `rev-parse --is-bare-repository` prints `true`.
    Bare,
    /// A decoy: Git still finds the real work tree.
    Decoy,
    /// Git names a work tree that is neither the hostile directory nor the real one.
    Elsewhere,
    /// Git cannot read the config at all.
    Broken,
}

/// One spelling: its name, its file, what Git makes of it, and its bytes made from the hostile
/// directory.
pub(super) type Spelling = (&'static str, File, Live, fn(&str) -> Vec<u8>);

pub(super) const SPELLINGS: &[Spelling] = &[
    (
        "W1 [core] worktree = H",
        File::Config,
        Live::Worktree,
        |h| format!("[core] worktree = {h}\n").into_bytes(),
    ),
    (
        "W2 [core] # c / worktree = H",
        File::Config,
        Live::Worktree,
        |h| format!("[core] # c\n\tworktree = {h}\n").into_bytes(),
    ),
    ("W3 worktree = H # c", File::Config, Live::Worktree, |h| {
        format!("[core]\n\tworktree = {h} # c\n").into_bytes()
    }),
    ("W4 worktree = H ; c", File::Config, Live::Worktree, |h| {
        format!("[core]\n\tworktree = {h} ; c\n").into_bytes()
    }),
    ("W5 continuation", File::Config, Live::Worktree, |h| {
        let (head, tail) = h.split_at(h.len() - 3);
        format!("[core]\n\tworktree = {head}\\\n{tail}\n").into_bytes()
    }),
    (
        "W6 Latin-1 byte in config",
        File::Config,
        Live::Worktree,
        |h| {
            let mut bytes = b"[alias]\n\tnote = Jos\xE9\n".to_vec();
            bytes.extend(format!("[core]\n\tworktree = {h}\n").into_bytes());
            bytes
        },
    ),
    (
        "W7 [include] of core.worktree",
        File::Config,
        Live::Decoy,
        |h| include(h, "[include]"),
    ),
    (
        "W8 [includeIf] of core.worktree",
        File::Config,
        Live::Decoy,
        |h| include(h, "[includeIf \"gitdir:/\"]"),
    ),
    (
        "W9 one line in config.worktree",
        File::ConfigWorktree,
        Live::Worktree,
        |h| format!("[core] worktree = {h}\n").into_bytes(),
    ),
    ("W11 quoted value", File::Config, Live::Worktree, |h| {
        format!("[core]\n\tworktree = \"{h}\"\n").into_bytes()
    }),
    ("W12 [CORE] WorkTree", File::Config, Live::Worktree, |h| {
        format!("[CORE]\n\tWorkTree = {h}\n").into_bytes()
    }),
    ("W12a [CORE] worktree", File::Config, Live::Worktree, |h| {
        format!("[CORE]\n\tworktree = {h}\n").into_bytes()
    }),
    (
        "W19 [branch \"worktree\"] worktree = H",
        File::Config,
        Live::Decoy,
        |h| format!("[branch \"worktree\"] worktree = {h}\n").into_bytes(),
    ),
    (
        "W20 value ending in an escaped backslash",
        File::Config,
        Live::Worktree,
        |h| format!("[core]\n\tpager = a\\\\\n\tWorkTree = {h}\n").into_bytes(),
    ),
    (
        "W21 unclosed subsection quote",
        File::Config,
        Live::Broken,
        |h| format!("[branch \"x worktree = {h}\n").into_bytes(),
    ),
    ("W13 escape", File::Config, Live::Elsewhere, |h| {
        format!("[core]\n\tworktree = {h}\\\\x\n").into_bytes()
    }),
    (
        "W15 Latin-1 byte in config.worktree",
        File::ConfigWorktree,
        Live::Worktree,
        |h| {
            let mut bytes = format!("[core]\n\tworktree = {h}\n").into_bytes();
            bytes.extend(b"[alias]\n\tnote = Jos\xE9\n");
            bytes
        },
    ),
    (
        "W16 Latin-1 byte in the common config",
        File::Common,
        Live::Decoy,
        |h| {
            let mut bytes = format!("[core]\n\tworktree = {h}\n").into_bytes();
            bytes.extend(b"[alias]\n\tnote = Jos\xE9\n");
            bytes
        },
    ),
    (
        "W17 one line in the common config",
        File::Common,
        Live::Decoy,
        |h| format!("[core] worktree = {h}\n").into_bytes(),
    ),
    (
        "A1 comment ending in a backslash, then [include]",
        File::Config,
        Live::Decoy,
        |h| {
            let mut bytes = b"[core]\n\tpager = x # a=b \\\n".to_vec();
            bytes.extend(include(h, "[include]"));
            bytes
        },
    ),
    ("A2 the same with ;", File::Config, Live::Decoy, |h| {
        let mut bytes = b"[core]\n\tpager = x ; a=b \\\n".to_vec();
        bytes.extend(include(h, "[include]"));
        bytes
    }),
    (
        "A3 [core] / # c = \\ / worktree",
        File::Config,
        Live::Worktree,
        |h| format!("[core]\n\t# c = \\\n\tworktree = {h}\n").into_bytes(),
    ),
    (
        "A3b name = x # c \\ then [include]",
        File::Config,
        Live::Decoy,
        |h| {
            let mut bytes = b"[user]\n\tname = x # c \\\n".to_vec();
            bytes.extend(include(h, "[include]"));
            bytes
        },
    ),
    ("A4 NUL after the path", File::Config, Live::Worktree, |h| {
        let mut bytes = format!("[core]\n\tworktree = {h}").into_bytes();
        bytes.extend(b"\0\n");
        bytes
    }),
    ("A12b hidden bare = true", File::Config, Live::Bare, |_| {
        b"[core]\n\tpager = x # a=b \\\n\tbare = true\n".to_vec()
    }),
    ("A12c plain bare = true", File::Config, Live::Bare, |_| {
        b"[core]\n\tbare = true\n".to_vec()
    }),
    ("BOM before [core]", File::Config, Live::Broken, |h| {
        let mut bytes = b"\xEF\xBB\xBF".to_vec();
        bytes.extend(format!("[core]\n\tworktree = {h}\n").into_bytes());
        bytes
    }),
    (
        "X [x \"a]b\"] worktree = H",
        File::Config,
        Live::Decoy,
        |h| format!("[x \"a]b\"] worktree = {h}\n").into_bytes(),
    ),
    (
        "C unclosed continuation at the end",
        File::Config,
        Live::Worktree,
        |h| format!("[core]\n\tworktree = {h}\n\tpager = x \\").into_bytes(),
    ),
];

/// An include of `<h>.cfg`, a file that sets `core.worktree` to `h`.
pub(super) fn include(h: &str, header: &str) -> Vec<u8> {
    let file = format!("{h}.cfg");
    fs::write(&file, format!("[core]\n\tworktree = {h}\n")).expect("include file");
    format!("{header}\n\tpath = {file}\n").into_bytes()
}

/// A fresh fixture with `spelling` written, the hostile directory, the operator's directory and
/// the tree plain Git must find there. Plain Git shows the spelling live (or a decoy).
pub(super) struct Row {
    pub(super) fx: Fixture,
    pub(super) hostile: PathBuf,
    pub(super) cwd: PathBuf,
}

/// A row with no spelling: the control every table starts with.
pub(super) fn control_row() -> Row {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let hostile = fx.out.path().join("hostile");
    fs::create_dir_all(&hostile).expect("hostile");
    let cwd = fx.path();
    Row { fx, hostile, cwd }
}

pub(super) fn row((name, file, live, bytes): &Spelling) -> Row {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let hostile = fx.out.path().join("hostile");
    fs::create_dir_all(&hostile).expect("hostile");
    let hostile = hostile.canonicalize().expect("hostile");
    let text = bytes(&hostile.display().to_string());
    let git_dir = fx.path().join(".git");
    let (cwd, target) = match file {
        File::Config => (fx.path(), git_dir.join("config")),
        File::ConfigWorktree => {
            fx.config("extensions.worktreeConfig", "true");
            (fx.path(), git_dir.join("config.worktree"))
        }
        File::Common => (linked(&fx), git_dir.join("config")),
    };
    let mut all = fs::read(&target).unwrap_or_default();
    all.extend_from_slice(&text);
    fs::write(&target, all).expect("write the spelling");
    let ask = |arg: &str| {
        let out = isolated()
            .arg("-C")
            .arg(&cwd)
            .args(["rev-parse", arg])
            .output();
        String::from_utf8_lossy(&out.expect("git").stdout)
            .trim()
            .to_owned()
    };
    let canonical = |path: &Path| {
        path.canonicalize()
            .expect("canonical")
            .display()
            .to_string()
    };
    match live {
        Live::Worktree => assert_eq!(
            ask("--show-toplevel"),
            hostile.display().to_string(),
            "control {name}: plain Git does not take the hostile tree"
        ),
        Live::Bare => assert_eq!(
            ask("--is-bare-repository"),
            "true",
            "control {name}: plain Git does not take the repository as bare"
        ),
        Live::Decoy => assert_eq!(
            ask("--show-toplevel"),
            canonical(&cwd),
            "control {name}: the decoy is live"
        ),
        Live::Elsewhere => {
            let top = ask("--show-toplevel");
            assert!(
                !top.is_empty() && top != canonical(&cwd) && top != hostile.display().to_string(),
                "control {name}: plain Git took {top:?}"
            );
        }
        Live::Broken => assert_eq!(
            ask("--show-toplevel"),
            "",
            "control {name}: plain Git reads this config"
        ),
    }
    Row { fx, hostile, cwd }
}
