//! What a Git config file says about the work tree, read from its bytes before any program runs.
//!
//! This is not Git's config grammar, and it does not try to be one: every construct Git reads
//! and a scanner would miss is a hole. So the scanner over-approximates and fails closed. A file
//! is refused when it is not UTF-8, cannot be read, or holds `include`, `worktree` or `bare`
//! (ASCII case-insensitive, anywhere, comments included) in any form but these plain lines, each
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
    for line in text.lines().map(str::trim) {
        let lower = line.to_ascii_lowercase();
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
