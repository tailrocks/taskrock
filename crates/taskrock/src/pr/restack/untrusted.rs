//! The untrusted roots of a restack: every directory a pull request, or a checkout around the
//! operator's directory, can put files in.
//!
//! Before any program runs they are read from the filesystem: every ancestor of the operator's
//! directory that holds a `.git` entry (valid or not) is a work tree, and a `.git` file leads
//! to its Git directory, the common directory, the main work tree and every linked work tree.
//! Once the sealed `git` exists, what Git itself reports is added (see `RealGit`). The set is a
//! union: an answer can widen it, never narrow it.

use std::{
    fs,
    path::{Path, PathBuf},
};

use super::program_path::canonical;

/// Work trees (a value inside one is refused) and Git directories (inside a work tree, a config
/// file there is still the repository's own, and never a checked-out file).
#[derive(Debug, Clone, Default)]
pub(super) struct Roots {
    trees: Vec<PathBuf>,
    git_dirs: Vec<PathBuf>,
    /// The top of the work tree Git found, once it was asked: Git reads a relative config
    /// origin from there.
    top: Option<PathBuf>,
}

impl Roots {
    /// The roots seen from `cwd` without running anything.
    pub(super) fn discover(cwd: &Path) -> Self {
        let mut roots = Self::default();
        let spellings = [cwd.to_path_buf(), canonical(cwd)];
        for start in &spellings {
            for dir in start.ancestors() {
                roots.enclosing(dir);
            }
        }
        roots
    }

    /// `dir`, when it holds a `.git` entry, and what that entry leads to.
    fn enclosing(&mut self, dir: &Path) {
        let dot = dir.join(".git");
        if fs::symlink_metadata(&dot).is_err() {
            return;
        }
        self.add_tree(dir);
        if dot.is_dir() {
            self.add_git_dir(&dot);
            self.linked_of(&dot);
            return;
        }
        let Some(git_dir) = gitdir_of(&dot, dir) else {
            return;
        };
        self.add_git_dir(&git_dir);
        let common = read_path(&git_dir.join("commondir"), &git_dir).unwrap_or(git_dir);
        self.add_common(&common);
    }

    /// The common directory, the main work tree it belongs to, and every linked work tree.
    pub(super) fn add_common(&mut self, common: &Path) {
        let common = &canonical(common);
        self.add_git_dir(common);
        if common.file_name().is_some_and(|name| name == ".git")
            && let Some(main) = common.parent()
        {
            self.add_tree(main);
        }
        self.linked_of(common);
    }

    /// Every linked work tree recorded in `<common>/worktrees/*/gitdir`.
    fn linked_of(&mut self, common: &Path) {
        let Ok(entries) = fs::read_dir(common.join("worktrees")) else {
            return;
        };
        for entry in entries.filter_map(Result::ok) {
            let admin = entry.path();
            if let Some(dot) = read_path(&admin.join("gitdir"), &admin)
                && let Some(tree) = dot.parent()
            {
                self.add_tree(tree);
            }
        }
    }

    /// The top level Git reports for the operator's directory, a work tree too.
    pub(super) fn set_top(&mut self, top: &Path) {
        self.add_tree(top);
        self.top = Some(top.to_path_buf());
    }

    pub(super) fn top(&self) -> Option<&Path> {
        self.top.as_deref()
    }

    pub(super) fn add_tree(&mut self, tree: &Path) {
        push(&mut self.trees, tree);
    }

    pub(super) fn add_git_dir(&mut self, git_dir: &Path) {
        push(&mut self.git_dirs, git_dir);
    }

    pub(super) fn is_empty(&self) -> bool {
        self.trees.is_empty()
    }

    pub(super) fn trees(&self) -> &[PathBuf] {
        &self.trees
    }

    pub(super) fn git_dirs(&self) -> &[PathBuf] {
        &self.git_dirs
    }

    /// Every root, work trees first; each canonical and as first spelled.
    pub(super) fn all(&self) -> Vec<PathBuf> {
        self.trees.iter().chain(&self.git_dirs).cloned().collect()
    }
}

/// Keep `path` canonical, and as spelled when that differs (a value is also refused when it
/// spells a root), each once.
fn push(list: &mut Vec<PathBuf>, path: &Path) {
    for path in [canonical(path), path.to_path_buf()] {
        if path.is_absolute() && !list.contains(&path) {
            list.push(path);
        }
    }
}

/// The Git directory a `.git` file names (`gitdir: <path>`, relative to `dir`).
fn gitdir_of(dot: &Path, dir: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(dot).ok()?;
    let path = text.lines().next()?.strip_prefix("gitdir:")?.trim();
    Some(dir.join(path)).filter(|path| path.is_dir())
}

/// The path written in `file`, relative to `base` when it is relative.
fn read_path(file: &Path, base: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(file).ok()?;
    let line = text.lines().next()?.trim();
    (!line.is_empty()).then(|| base.join(line))
}
