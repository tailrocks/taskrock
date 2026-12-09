//! What a repository must not have, judged from bytes before any program runs. Restack refuses:
//! - a shallow repository, whose history the rebase cannot check;
//! - an alternate object directory, followed as Git follows them (see [`super::alternates`]),
//!   inside a work tree;
//! - a primary object directory that is a link or resolves elsewhere.

use std::{
    fs,
    path::{Path, PathBuf},
};

use super::{
    alternates::Alternates,
    program_path::{canonical, inside_any},
};

/// How deep Git follows alternates of alternates.
const ALTERNATE_DEPTH: usize = 5;

/// Check the repository whose common directory is `common` against the work trees `trees`.
///
/// # Errors
///
/// Returns the refusal text when the repository is shallow, its object directory is not
/// `<common>/objects`, or an alternate lies in a work tree.
pub(super) fn check(common: &Path, trees: &[PathBuf]) -> Result<(), String> {
    if fs::symlink_metadata(common.join("shallow")).is_ok() {
        return Err("restack needs full history: run git fetch --unshallow".to_owned());
    }
    let objects = common.join("objects");
    let (found, expected) = (canonical(&objects), canonical(common).join("objects"));
    if found != expected {
        return Err(format!(
            "the object directory {} resolves to {}, not to {}; restack refuses it",
            objects.display(),
            found.display(),
            expected.display()
        ));
    }
    alternates(&objects, trees, 0)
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

/// Every alternate of `objects`, and theirs, outside every work tree. Each is judged on its
/// canonical path.
fn alternates(objects: &Path, trees: &[PathBuf], depth: usize) -> Result<(), String> {
    for alternate in Alternates::read(objects)?.iter() {
        let path = alternate.resolve(objects);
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
