//! What a repository must not have, judged from bytes before any program runs. Restack refuses:
//! - a shallow repository, whose history the rebase cannot check;
//! - an alternate object directory, followed as Git follows them, inside a work tree.

use std::{
    fs,
    path::{Path, PathBuf},
};

use super::{
    program_path::{canonical, inside_any},
    untrusted::read_text,
};

/// How deep Git follows alternates of alternates.
const ALTERNATE_DEPTH: usize = 5;

/// Check the repository whose common directory is `common` against the work trees `trees`.
///
/// # Errors
///
/// Returns the refusal text when the repository is shallow or an alternate lies in a work tree.
pub(super) fn check(common: &Path, trees: &[PathBuf]) -> Result<(), String> {
    if fs::symlink_metadata(common.join("shallow")).is_ok() {
        return Err("restack needs full history: run git fetch --unshallow".to_owned());
    }
    alternates(&common.join("objects"), trees, 0)
}

/// The work tree `path` lies in: the nearest ancestor with a `.git` entry, unless the path
/// passes through a `.git` directory first.
fn tree_holding(path: &Path) -> Option<PathBuf> {
    for dir in canonical(path).ancestors() {
        if dir.file_name().is_some_and(|name| name == ".git") {
            return None;
        }
        if fs::symlink_metadata(dir.join(".git")).is_ok() {
            return Some(dir.to_path_buf());
        }
    }
    None
}

/// Every alternate of `objects`, and theirs, outside every work tree.
///
/// A line is read as Git reads it: a path as written, so nothing is trimmed (a blank at either
/// end is part of the name, and the line is refused), an empty line and a line that starts with
/// `#` are skipped, and a relative path is relative to `objects`. A path is judged canonical.
fn alternates(objects: &Path, trees: &[PathBuf], depth: usize) -> Result<(), String> {
    let file = objects.join("info/alternates");
    let Some(text) = read_text(&file)? else {
        return Ok(());
    };
    for line in text.split('\n') {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let refuse = |why: &str| format!("{} holds {why}; restack refuses it", file.display());
        if line.starts_with(char::is_whitespace) || line.ends_with(char::is_whitespace) {
            return Err(refuse("a line with leading or trailing whitespace"));
        }
        if line.starts_with('"') {
            return Err(refuse("a quoted alternate"));
        }
        let path = canonical(&objects.join(line));
        let tree = tree_holding(&path).or_else(|| {
            trees
                .iter()
                .find(|tree| inside_any(&path, std::slice::from_ref(tree)))
                .cloned()
        });
        if let Some(tree) = tree {
            return Err(format!(
                "the alternate object directory {} is inside the work tree {}; restack refuses it",
                path.display(),
                tree.display()
            ));
        }
        if depth < ALTERNATE_DEPTH {
            alternates(&path, trees, depth + 1)?;
        }
    }
    Ok(())
}
