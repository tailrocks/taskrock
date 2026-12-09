//! The repository Git uses from the operator's directory, judged from bytes before any program
//! runs. Restack refuses:
//! - a bare repository: it needs a work tree;
//! - a Git or common directory inside a work tree, unless it is reached through that tree's own
//!   `.git` (the main `.git`, a linked worktree's or a submodule's directory in it). A pull
//!   request can track a directory shaped like a bare repository, and Git would then read its
//!   `config`, but it can never track a `.git`;
//! - an alternate object directory, followed as Git follows them, inside a work tree;
//! - a shallow repository, whose history the rebase cannot check.

use std::{
    fs,
    path::{Path, PathBuf},
};

use super::{
    config_bytes,
    program_path::{canonical, inside_any},
    untrusted::{gitdir_of, read_path, read_text},
};

/// How deep Git follows alternates of alternates.
const ALTERNATE_DEPTH: usize = 5;

/// Check the repository Git finds from `cwd` (canonical) against the work trees `trees`.
///
/// # Errors
///
/// Returns the refusal text when the repository is bare or shallow, when its Git or common
/// directory lies in a work tree, or when an alternate does.
pub(super) fn check(cwd: &Path, trees: &[PathBuf]) -> Result<(), String> {
    let Some((git_dir, direct)) = git_dir_from(cwd)? else {
        return Ok(());
    };
    let common =
        read_path(&git_dir.join("commondir"), &git_dir)?.unwrap_or_else(|| git_dir.clone());
    for dir in [&git_dir, &common] {
        if let Some(tree) = tree_holding(dir) {
            return Err(format!(
                "the Git directory {} is inside the work tree {}; restack refuses it",
                canonical(dir).display(),
                tree.display()
            ));
        }
    }
    let main = canonical(&git_dir) == canonical(&common);
    if main && (direct || config_bytes::read(&common.join("config"))?.bare) {
        return Err(format!(
            "restack needs a work tree; {} is a bare repository",
            git_dir.display()
        ));
    }
    if fs::symlink_metadata(common.join("shallow")).is_ok() {
        return Err("restack needs full history: run git fetch --unshallow".to_owned());
    }
    alternates(&common.join("objects"), trees, 0)
}

/// The Git directory Git finds from `cwd`, and whether it was found directly (a directory shaped
/// like one, with no `.git` entry): at each ancestor a `.git` entry first, then the ancestor
/// itself, as Git looks.
fn git_dir_from(cwd: &Path) -> Result<Option<(PathBuf, bool)>, String> {
    for dir in cwd.ancestors() {
        let dot = dir.join(".git");
        if fs::symlink_metadata(&dot).is_ok() {
            if dot.is_dir() {
                return Ok(Some((dot, false)));
            }
            return Ok(gitdir_of(&dot, dir)?.map(|git_dir| (git_dir, false)));
        }
        if dir.join("HEAD").is_file() && dir.join("objects").is_dir() && dir.join("refs").is_dir() {
            return Ok(Some((dir.to_path_buf(), true)));
        }
    }
    Ok(None)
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
fn alternates(objects: &Path, trees: &[PathBuf], depth: usize) -> Result<(), String> {
    let file = objects.join("info/alternates");
    let Some(text) = read_text(&file)? else {
        return Ok(());
    };
    for line in text.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('"') {
            return Err(format!(
                "{} holds a quoted alternate; restack refuses it",
                file.display()
            ));
        }
        let path = objects.join(line);
        let tree = tree_holding(&path).or_else(|| {
            trees
                .iter()
                .find(|tree| inside_any(&path, std::slice::from_ref(tree)))
                .cloned()
        });
        if let Some(tree) = tree {
            return Err(format!(
                "the alternate object directory {} is inside the work tree {}; restack refuses it",
                canonical(&path).display(),
                tree.display()
            ));
        }
        if depth < ALTERNATE_DEPTH {
            alternates(&path, trees, depth + 1)?;
        }
    }
    Ok(())
}
