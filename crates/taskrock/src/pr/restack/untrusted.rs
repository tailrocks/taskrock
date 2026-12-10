//! The roots of a restack, found by restack itself before any program runs.
//!
//! The repository is the first `.git` entry on the way up from the operator's directory. A
//! directory is the Git directory. A file must say exactly `gitdir: <path>` and name a
//! directory; a symlink is followed as the file system follows it. The common directory is
//! what `commondir` names, when there is such a file. Anything else is refused. The repository's
//! own config is never read by this discovery: Git is told where the repository and its work tree
//! are (`--git-dir`, `--work-tree`), and `core.worktree` and `core.bare` name nothing. Git does
//! read it for the identity query, where `identity::check` judges every entry.
//!
//! Every directory a pull request, or a checkout around the operator's directory, can put files
//! in is a root: the work tree, the Git and common directories, the main work tree (the parent
//! of a common directory named `.git`), every linked work tree, and every ancestor of the
//! operator's directory that holds any `.git` entry. A broken `.git` in an ancestor is only a
//! root. An ancestor that is some other repository is a root only for programs and values that
//! are not the operator's own configuration (`Roots::own` leaves it out), unless the repository
//! is a submodule of it.

use std::{
    fs, io,
    path::{Component, Path, PathBuf},
};

use super::program_path::{canonical, inside_any};

/// The repository restack works on.
#[derive(Debug, Clone)]
pub(super) struct Repo {
    pub(super) tree: PathBuf,
    pub(super) git_dir: PathBuf,
    pub(super) common: PathBuf,
}

/// Work trees and Git directories: a path inside either is refused.
#[derive(Debug, Clone, Default)]
pub(super) struct Roots {
    trees: Vec<PathBuf>,
    git_dirs: Vec<PathBuf>,
    /// The roots added only because an ancestor of the operator's directory holds a `.git`
    /// entry that is not the pull request's repository. They count as unrelated to it only once
    /// [`Roots::keep_unrelated`] has proven it; until then they are its own.
    around: Vec<Around>,
}

/// An ancestor repository of the operator's directory, and the roots it added.
#[derive(Debug, Clone)]
struct Around {
    /// `None` when its `.git` entry cannot be followed: nothing is known about it.
    repo: Option<Repo>,
    roots: Vec<PathBuf>,
}

impl Roots {
    /// The repository found from `cwd` and every root around it, from the file system only.
    ///
    /// # Errors
    ///
    /// Returns the refusal text when no `.git` entry is found, when the nearest one cannot be
    /// followed exactly, or when a linked work tree's record cannot be read.
    pub(super) fn discover(cwd: &Path) -> Result<(Repo, Self), String> {
        let mut roots = Self::default();
        let physical = canonical(cwd);
        let repo = repository(&physical)?;
        roots.add_tree(&repo.tree);
        roots.add_git_dir(&repo.git_dir);
        roots.add_common(&repo.common)?;
        for start in [cwd.to_path_buf(), physical] {
            for dir in start.ancestors().filter(|dir| holds_dot_git(dir)) {
                roots.enclosing(dir, &repo)?;
            }
        }
        Ok((repo, roots))
    }

    /// `dir`, which holds a `.git` entry: a work tree, and what the entry leads to when it can
    /// be followed. A broken entry adds nothing more. What this adds is the pull request's own
    /// only when `dir` is the superproject `repo` is a submodule of; otherwise it is
    /// `around` until [`Roots::keep_unrelated`] proves it unrelated.
    fn enclosing(&mut self, dir: &Path, repo: &Repo) -> Result<(), String> {
        let before = self.all();
        self.add_tree(dir);
        let (mut superproject, mut found_repo) = (false, None);
        if let Ok(Some(found)) = repository_at(dir) {
            superproject = canonical(&repo.common).starts_with(canonical(&found.git_dir));
            self.add_git_dir(&found.git_dir);
            self.add_common(&found.common)?;
            found_repo = Some(found);
        }
        if !superproject {
            let roots = self
                .all()
                .into_iter()
                .filter(|root| !before.contains(root))
                .collect();
            self.around.push(Around {
                repo: found_repo,
                roots,
            });
        }
        Ok(())
    }

    /// The repositories around the operator's directory whose `.git` entry could be followed.
    pub(super) fn around_repos(&self) -> Vec<Repo> {
        self.around
            .iter()
            .filter_map(|around| around.repo.clone())
            .collect()
    }

    /// Keep as unrelated only the around repositories whose Git directory is in `proven`: every
    /// other one, a broken entry included, is the pull request's own.
    pub(super) fn keep_unrelated(&mut self, proven: &[PathBuf]) {
        self.around.retain(|around| {
            around
                .repo
                .as_ref()
                .is_some_and(|repo| proven.contains(&repo.git_dir))
        });
    }

    fn is_around(&self, root: &Path) -> bool {
        self.around
            .iter()
            .any(|around| around.roots.iter().any(|have| have == root))
    }

    /// The common directory, the main work tree it belongs to, and every linked work tree.
    fn add_common(&mut self, common: &Path) -> Result<(), String> {
        self.add_git_dir(common);
        if common.file_name().is_some_and(|name| name == ".git")
            && let Some(main) = common.parent()
        {
            self.add_tree(main);
        }
        let dir = common.join("worktrees");
        let unreadable = || format!("{} cannot be read; restack refuses it", dir.display());
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(unreadable()),
        };
        for entry in entries {
            let admin = entry.map_err(|_| unreadable())?.path();
            let record = admin.join("gitdir");
            if let Some(text) = read_text(&record)? {
                let line = one_line(&text)
                    .filter(|line| !line.is_empty())
                    .ok_or_else(|| {
                        format!(
                            "{} is not one line naming a path; restack refuses it",
                            record.display()
                        )
                    })?;
                if let Some(tree) = admin.join(line).parent() {
                    self.add_tree(tree);
                }
            }
        }
        Ok(())
    }

    fn add_tree(&mut self, tree: &Path) {
        push(&mut self.trees, tree);
    }

    fn add_git_dir(&mut self, git_dir: &Path) {
        push(&mut self.git_dirs, git_dir);
    }

    /// Every work tree.
    pub(super) fn trees(&self) -> &[PathBuf] {
        &self.trees
    }

    /// Every root, work trees first; each canonical and as first spelled.
    pub(super) fn all(&self) -> Vec<PathBuf> {
        self.trees.iter().chain(&self.git_dirs).cloned().collect()
    }

    /// The roots a pull request can write to: every root except those of an unrelated
    /// repository around the operator's directory (a dotfiles repository holding the home
    /// directory, say). A superproject of a submodule stays in.
    pub(super) fn own(&self) -> Vec<PathBuf> {
        self.all()
            .into_iter()
            .filter(|root| !self.is_around(root))
            .collect()
    }

    /// Whether the config file `file` may set the committer identity: it is outside every work
    /// tree of the pull request's repository, or it is below `.git` of the deepest such tree
    /// that holds it, which that pull request cannot track. A tree below another tree's `.git`
    /// is the deepest one, so the outer `.git` exemption never covers it. The path is taken as
    /// Git printed it, and a `..` in it is never trusted.
    pub(super) fn may_set_identity(&self, file: &Path) -> bool {
        let own: Vec<&PathBuf> = self
            .trees
            .iter()
            .filter(|tree| !self.is_around(tree))
            .filter(|tree| inside_any(file, std::slice::from_ref(*tree)))
            .collect();
        let depth = |tree: &Path| canonical(tree).components().count();
        let Some(deepest) = own.iter().map(|tree| depth(tree)).max() else {
            return true;
        };
        own.iter()
            .filter(|tree| depth(tree) == deepest)
            .any(|tree| {
                file.strip_prefix(tree).is_ok_and(|rest| {
                    let mut parts = rest.components();
                    parts.next().is_some_and(|part| part.as_os_str() == ".git")
                        && parts.all(|part| matches!(part, Component::Normal(_)))
                })
            })
    }
}

/// Keep `path` canonical, and as spelled when that differs, each once.
fn push(list: &mut Vec<PathBuf>, path: &Path) {
    for path in [canonical(path), path.to_path_buf()] {
        if path.is_absolute() && !list.contains(&path) {
            list.push(path);
        }
    }
}

fn holds_dot_git(dir: &Path) -> bool {
    fs::symlink_metadata(dir.join(".git")).is_ok()
}

/// Whether `dir` may be a work tree of the repository whose common directory is `common`: its
/// `.git` entry leads there, or cannot be followed.
pub(super) fn may_be_tree_of(dir: &Path, common: &Path) -> bool {
    repository_at(dir).map_or(true, |found| {
        found.is_some_and(|repo| canonical(&repo.common) == canonical(common))
    })
}

/// The repository of the nearest ancestor of `cwd` (inclusive) that holds a `.git` entry.
fn repository(cwd: &Path) -> Result<Repo, String> {
    for dir in cwd.ancestors() {
        if let Some(found) = repository_at(dir)? {
            return Ok(found);
        }
    }
    Err(no_work_tree())
}

pub(super) fn no_work_tree() -> String {
    "the work tree is not found from the current directory; run restack inside it".to_owned()
}

/// The repository whose `.git` entry is in `dir`, `None` when there is no entry.
fn repository_at(dir: &Path) -> Result<Option<Repo>, String> {
    let dot = dir.join(".git");
    if fs::symlink_metadata(&dot).is_err() {
        return Ok(None);
    }
    let git_dir = if dot.is_dir() {
        dot
    } else {
        pointer_target(&dot, dir)?
    };
    let common = common_dir(&git_dir)?;
    Ok(Some(Repo {
        tree: dir.to_path_buf(),
        git_dir,
        common,
    }))
}

/// The directory the `.git` file `dot` names, which must say exactly `gitdir: <path>`.
fn pointer_target(dot: &Path, dir: &Path) -> Result<PathBuf, String> {
    let refuse = || {
        format!(
            "{} is not a directory or a plain `gitdir: <path>` file naming one; restack refuses it",
            dot.display()
        )
    };
    if !dot.is_file() {
        return Err(refuse());
    }
    let text = read_text(dot)?.ok_or_else(refuse)?;
    let line = one_line(&text).ok_or_else(refuse)?;
    let path = line
        .strip_prefix("gitdir: ")
        .filter(|path| !path.is_empty())
        .ok_or_else(refuse)?;
    let target = dir.join(path);
    target
        .is_dir()
        .then(|| canonical(&target))
        .ok_or_else(refuse)
}

/// The common directory of `git_dir`: what its `commondir` file names, or itself.
fn common_dir(git_dir: &Path) -> Result<PathBuf, String> {
    let file = git_dir.join("commondir");
    if fs::symlink_metadata(&file).is_err() {
        return Ok(git_dir.to_path_buf());
    }
    let refuse = || {
        format!(
            "{} is not one line naming a directory; restack refuses it",
            file.display()
        )
    };
    let text = read_text(&file)?.ok_or_else(refuse)?;
    let line = one_line(&text)
        .filter(|line| !line.is_empty())
        .ok_or_else(refuse)?;
    let target = git_dir.join(line);
    target
        .is_dir()
        .then(|| canonical(&target))
        .ok_or_else(refuse)
}

/// Whether `text` holds neither a NUL nor a carriage return: the bytes on which Git's C-string
/// reading and a path resolver part ways. `.git`, `commondir`, a linked tree's `gitdir` and
/// `objects/info/alternates` all start from this one rule.
pub(super) fn is_plain(text: &str) -> bool {
    !text.contains(['\0', '\r'])
}

/// The only line of `text`: one `\n` or `\r\n` ends it, and it is [`is_plain`] and holds no
/// other break.
fn one_line(text: &str) -> Option<&str> {
    let line = text
        .strip_suffix("\r\n")
        .or_else(|| text.strip_suffix('\n'))?;
    (is_plain(line) && !line.contains('\n')).then_some(line)
}

/// The text of `file`, `None` when it is missing.
///
/// # Errors
///
/// Returns the refusal text, naming `file`, when it cannot be read or is not UTF-8.
pub(super) fn read_text(file: &Path) -> Result<Option<String>, String> {
    let refuse = |why: &str| format!("{} {why}; restack refuses it", file.display());
    match fs::read(file) {
        Ok(bytes) => String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| refuse("holds a byte that is not UTF-8")),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(refuse("cannot be read")),
    }
}
