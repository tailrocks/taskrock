//! What a Git config file says about the work tree, read from its bytes before any program runs.
//!
//! This is not Git's config grammar, and it does not try to be one: every construct Git reads
//! and a scanner would miss is a hole. So the scanner over-approximates and fails closed, on keys
//! only. Lines that end in a continuation are joined first, keeping the backslash. A line's key
//! side is its text before the first `=`, with the quoted subsection of a header line removed;
//! a value hides no key, so a branch named `worktree-x` is no setting. A file is refused when it
//! is not UTF-8, cannot be read, or has `include`, `worktree` or `bare` (ASCII
//! case-insensitive) on a key side, comments included, in any form but these plain lines, each
//! in a section opened by a header line that is exactly `[core]` or `[extensions]`:
//! - `worktree = <path>` under `[core]`, the form `git config core.worktree` writes, with no
//!   quote, comment, escape or continuation in the value;
//! - `bare = true` or `bare = false` under `[core]`;
//! - `worktreeConfig = true` or `worktreeConfig = false` under `[extensions]`.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

/// The plain settings of one config file that decide where Git's work tree is.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Plain {
    /// The last `core.worktree`, as written: relative values are relative to the Git directory.
    pub(super) worktree: Option<PathBuf>,
    /// `core.bare = true`.
    pub(super) bare: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Section {
    Core,
    Extensions,
    Other,
}

/// The plain settings of `file`; a missing file has none.
///
/// # Errors
///
/// Returns the refusal text, naming `file`, when it cannot be read, is not UTF-8, or holds an
/// include or a work-tree setting in any form but the plain ones.
pub(super) fn read(file: &Path) -> Result<Plain, String> {
    let refuse = |why: &str| {
        format!(
            "{} is not plain enough to read its work tree ({why}); restack refuses it",
            file.display()
        )
    };
    let bytes = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Plain::default()),
        Err(_) => return Err(refuse("it cannot be read")),
    };
    let text = String::from_utf8(bytes).map_err(|_| refuse("a byte that is not UTF-8"))?;
    let mut plain = Plain::default();
    let mut section = Section::Other;
    for line in logical_lines(&text) {
        let line = line.trim();
        let lower = key_side(line).to_ascii_lowercase();
        if lower.contains("include") {
            return Err(refuse("an include"));
        }
        if line.starts_with('[') {
            section = match line {
                "[core]" => Section::Core,
                "[extensions]" => Section::Extensions,
                _ => Section::Other,
            };
        }
        if ["worktree", "bare"].iter().any(|word| lower.contains(word))
            && !plain_line(line, section, &mut plain)
        {
            return Err(refuse("a work-tree setting that is not in its plain form"));
        }
    }
    Ok(plain)
}

/// The lines Git reads: a line ending in an odd number of backslashes continues on the next,
/// joined with its backslash kept, so the value is never plain.
fn logical_lines(text: &str) -> Vec<String> {
    let mut lines = vec![String::new()];
    for line in text.lines() {
        let mut open = false;
        if let Some(last) = lines.last_mut() {
            last.push_str(line);
            open = (line.len() - line.trim_end_matches('\\').len()) % 2 == 1;
        }
        if !open {
            lines.push(String::new());
        }
    }
    lines
}

/// The text before the first `=`, with the quoted subsection of a header line removed. A header
/// whose quote or bracket does not close keeps all of its text.
fn key_side(line: &str) -> String {
    let mut key = String::new();
    let (mut header, mut quoted, mut escaped) = (line.starts_with('['), false, false);
    for letter in line.chars() {
        if quoted {
            match (escaped, letter) {
                (false, '\\') => escaped = true,
                (false, '"') => quoted = false,
                _ => escaped = false,
            }
            continue;
        }
        match letter {
            '"' if header => quoted = true,
            ']' if header => header = false,
            '=' if !header => break,
            _ => {}
        }
        key.push(letter);
    }
    if header { line.to_owned() } else { key }
}

/// Record `line` when it is one of the plain lines; `false` when it is not.
fn plain_line(line: &str, section: Section, plain: &mut Plain) -> bool {
    let Some((key, value)) = line.split_once('=') else {
        return false;
    };
    let (key, value) = (key.trim(), value.trim());
    let boolean = matches!(value, "true" | "false");
    match (section, key) {
        (Section::Core, "worktree") if is_plain(value) => {
            plain.worktree = Some(PathBuf::from(value));
            true
        }
        (Section::Core, "bare") if boolean => {
            plain.bare = value == "true";
            true
        }
        (Section::Extensions, "worktreeConfig") => boolean,
        _ => false,
    }
}

/// A value with no quote, comment, escape or continuation.
fn is_plain(value: &str) -> bool {
    !value.is_empty() && !value.contains(['"', '#', ';', '\\'])
}
