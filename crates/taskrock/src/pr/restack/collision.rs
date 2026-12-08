use std::{ffi::OsString, path::Path};

use crate::error::Error;

use super::{Git, paths::command_bytes, paths::ignored_collision, paths::invalid_path};

pub(super) fn refuse_ignored_collisions(
    git: &dyn Git,
    root: &Path,
    changed: &[u8],
) -> Result<(), Error> {
    let paths = nul_entries(changed);
    if paths.iter().any(|path| invalid_path(path)) {
        return Err(Error::Refused(
            "invalid path changed by the target branch".to_owned(),
        ));
    }
    let ignored = command_bytes(
        git,
        &[
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ],
    )?;
    let tracked = command_bytes(git, &["ls-files", "-z"])?;
    let ignored = nul_entries(&ignored);
    let tracked = nul_entries(&tracked);
    let ignore_case = config_enabled(git, "core.ignorecase")?;
    let precompose = config_enabled(git, "core.precomposeunicode")?;
    if let Some(path) = paths.iter().find(|path| {
        parent_is_symlink(root, path)
            || ignored_collision_configured(path, &ignored, ignore_case, precompose)
            || conflict_prefix_collision(path, &ignored)
            || metadata_collision(root, path, &tracked)
    }) {
        return Err(Error::Refused(format!(
            "ignored files collide with path changed by the target branch: {}",
            String::from_utf8_lossy(path),
        )));
    }
    Ok(())
}

fn conflict_prefix_collision(prefix: &[u8], ignored: &[&[u8]]) -> bool {
    prefix.ends_with(b"~")
        && ignored.iter().any(|entry| {
            let entry = entry.strip_suffix(b"/").unwrap_or(entry);
            entry.starts_with(prefix)
        })
}

pub(super) fn refuse_changed_submodule_edits(
    git: &dyn Git,
    parent: &str,
    old: &str,
    new: &str,
    changed: &[u8],
) -> Result<(), Error> {
    let mut old_gitlinks = Vec::new();
    for revision in [old, parent] {
        old_gitlinks.extend(gitlinks_at(git, revision)?);
    }
    for path in nul_entries(changed) {
        let Some((_, old_commit)) = old_gitlinks.iter().find(|(gitlink, _)| gitlink == path) else {
            continue;
        };
        super::submodule_ranges::refuse_type_changes(git, parent, old, new, path)?;
        refuse_submodule_changes(git, path, old_commit, new)?;
    }
    Ok(())
}

fn refuse_submodule_changes(
    git: &dyn Git,
    path: &[u8],
    old_commit: &str,
    new_revision: &str,
) -> Result<(), Error> {
    let path_arg = path_os(path);
    let name = String::from_utf8_lossy(path).into_owned();
    let (success, status) = submodule_output(
        git,
        &path_arg,
        &[
            "status",
            "--porcelain",
            "-z",
            "--ignored=matching",
            "--ignore-submodules=none",
            "--untracked-files=all",
        ],
    )?;
    if !success {
        return Err(Error::Refused(format!("cannot check submodule {name}")));
    }
    super::paths::refuse_hidden_submodule_edits(git, &path_arg, &name)?;
    let (ignored, dirty) = partition_status(&status);
    if dirty {
        return Err(Error::Refused(format!(
            "submodule {name} has modified or untracked files"
        )));
    }
    let Some(new_commit) = gitlink_commit(git, new_revision, path)? else {
        if !ignored.is_empty() {
            return Err(Error::Refused(format!(
                "cannot compare ignored files in submodule {name}: target gitlink is missing"
            )));
        }
        return Ok(());
    };
    require_submodule_commit(git, &path_arg, &new_commit, &name)?;
    require_submodule_commit(git, &path_arg, old_commit, &name)?;
    let old = OsString::from(old_commit);
    let new = OsString::from(new_commit);
    let diff_args = [
        OsString::from("diff"),
        OsString::from("--no-renames"),
        OsString::from("--name-only"),
        OsString::from("-z"),
        old,
        new,
    ];
    let (success, diff) = run_submodule(git, &path_arg, &diff_args)?;
    if !success {
        return Err(Error::Refused(format!(
            "cannot compare submodule {name}; target commit is unavailable locally"
        )));
    }
    refuse_ignored_submodule_collisions(git, &path_arg, &ignored, &diff, &name)
}

fn refuse_ignored_submodule_collisions(
    git: &dyn Git,
    path: &OsString,
    ignored: &[Vec<u8>],
    diff: &[u8],
    name: &str,
) -> Result<(), Error> {
    let ignored_refs: Vec<_> = ignored.iter().map(Vec::as_slice).collect();
    let ignore_case = submodule_config(git, path, "core.ignorecase")?;
    let precompose = submodule_config(git, path, "core.precomposeunicode")?;
    if nul_entries(diff).iter().any(|changed| {
        ignored_collision_configured(changed, &ignored_refs, ignore_case, precompose)
    }) {
        return Err(Error::Refused(format!(
            "ignored files collide with paths changed in submodule {name}"
        )));
    }
    Ok(())
}

fn require_submodule_commit(
    git: &dyn Git,
    path: &OsString,
    commit: &str,
    name: &str,
) -> Result<(), Error> {
    let expression = format!("{commit}^{{commit}}");
    let args = ["cat-file", "-e", expression.as_str()];
    let (success, _) = submodule_output(git, path, &args)?;
    if !success {
        return Err(Error::Refused(format!(
            "cannot compare submodule {name}: target commit is unavailable locally"
        )));
    }
    Ok(())
}

fn partition_status(status: &[u8]) -> (Vec<Vec<u8>>, bool) {
    let mut ignored = Vec::new();
    let mut dirty = false;
    for entry in nul_entries(status) {
        if let Some(path) = entry.strip_prefix(b"!! ") {
            ignored.push(path.to_vec());
        } else {
            dirty = true;
        }
    }
    (ignored, dirty)
}

fn gitlink_commit(git: &dyn Git, revision: &str, path: &[u8]) -> Result<Option<String>, Error> {
    Ok(gitlinks_at(git, revision)?
        .into_iter()
        .find(|(gitlink, _)| gitlink == path)
        .map(|(_, commit)| commit))
}

fn gitlinks_at(git: &dyn Git, revision: &str) -> Result<Vec<(Vec<u8>, String)>, Error> {
    let tree = command_bytes(git, &["ls-tree", "-r", "-z", revision])?;
    Ok(nul_entries(&tree)
        .into_iter()
        .filter_map(|entry| {
            let tab = entry.iter().position(|byte| *byte == b'\t')?;
            let oid = entry[..tab].strip_prefix(b"160000 commit ")?;
            Some((
                entry[tab + 1..].to_vec(),
                String::from_utf8_lossy(oid).into_owned(),
            ))
        })
        .collect())
}

fn submodule_config(git: &dyn Git, path: &OsString, key: &str) -> Result<bool, Error> {
    let args = ["config", "--bool", "--get", key];
    let (success, value) = submodule_output(git, path, &args)?;
    Ok(success && value.starts_with(b"true"))
}

fn submodule_output(
    git: &dyn Git,
    path: &OsString,
    args: &[&str],
) -> Result<(bool, Vec<u8>), Error> {
    let args: Vec<_> = args.iter().map(OsString::from).collect();
    run_submodule(git, path, &args)
}

fn run_submodule(
    git: &dyn Git,
    path: &OsString,
    args: &[OsString],
) -> Result<(bool, Vec<u8>), Error> {
    let mut command = vec![OsString::from("-C"), path.clone()];
    command.extend_from_slice(args);
    git.run_os_bytes(&command).map_err(Error::Refused)
}

fn config_enabled(git: &dyn Git, key: &str) -> Result<bool, Error> {
    let (success, value) = git
        .run_bytes(&["config", "--bool", "--get", key])
        .map_err(Error::Refused)?;
    Ok(success && value.starts_with(b"true"))
}

fn ignored_collision_configured(
    path: &[u8],
    ignored: &[&[u8]],
    ignore_case: bool,
    precompose: bool,
) -> bool {
    if ignored_collision(path, ignored) {
        return true;
    }
    ignored.iter().any(|entry| {
        let trimmed = entry.strip_suffix(b"/").unwrap_or(entry);
        if ignore_case || precompose {
            paths_overlap(
                &canonical_latin(path, ignore_case),
                &canonical_latin(trimmed, ignore_case),
            )
        } else {
            false
        }
    })
}

fn canonical_latin(bytes: &[u8], ignore_case: bool) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(bytes) else {
        return if ignore_case {
            ascii_lowercase(bytes)
        } else {
            bytes.to_vec()
        };
    };
    let mut result = Vec::new();
    for character in text.chars() {
        if let Some((base, mark)) = latin_decomposition(character) {
            let base = if character.is_lowercase() {
                base.to_ascii_lowercase()
            } else {
                base
            };
            push_char(&mut result, base, ignore_case);
            result.extend_from_slice(mark.as_bytes());
        } else {
            push_char(&mut result, character, ignore_case);
        }
    }
    result
}

fn latin_decomposition(character: char) -> Option<(char, &'static str)> {
    let decomposition = match character {
        'À' | 'à' => ('A', "\u{300}"),
        'Á' | 'á' => ('A', "\u{301}"),
        'Â' | 'â' => ('A', "\u{302}"),
        'Ã' | 'ã' => ('A', "\u{303}"),
        'Ä' | 'ä' => ('A', "\u{308}"),
        'Å' | 'å' => ('A', "\u{30a}"),
        'Ç' | 'ç' => ('C', "\u{327}"),
        'È' | 'è' => ('E', "\u{300}"),
        'É' | 'é' => ('E', "\u{301}"),
        'Ê' | 'ê' => ('E', "\u{302}"),
        'Ë' | 'ë' => ('E', "\u{308}"),
        'Ì' | 'ì' => ('I', "\u{300}"),
        'Í' | 'í' => ('I', "\u{301}"),
        'Î' | 'î' => ('I', "\u{302}"),
        'Ï' | 'ï' => ('I', "\u{308}"),
        'Ñ' | 'ñ' => ('N', "\u{303}"),
        'Ò' | 'ò' => ('O', "\u{300}"),
        'Ó' | 'ó' => ('O', "\u{301}"),
        'Ô' | 'ô' => ('O', "\u{302}"),
        'Õ' | 'õ' => ('O', "\u{303}"),
        'Ö' | 'ö' => ('O', "\u{308}"),
        'Ù' | 'ù' => ('U', "\u{300}"),
        'Ú' | 'ú' => ('U', "\u{301}"),
        'Û' | 'û' => ('U', "\u{302}"),
        'Ü' | 'ü' => ('U', "\u{308}"),
        'Ý' | 'ý' => ('Y', "\u{301}"),
        'Ÿ' | 'ÿ' => ('Y', "\u{308}"),
        _ => return None,
    };
    Some(decomposition)
}

fn push_char(result: &mut Vec<u8>, character: char, ignore_case: bool) {
    if ignore_case && character.is_ascii() {
        result.push(character.to_ascii_lowercase() as u8);
    } else {
        let mut buffer = [0; 4];
        result.extend_from_slice(character.encode_utf8(&mut buffer).as_bytes());
    }
}

fn ascii_lowercase(bytes: &[u8]) -> Vec<u8> {
    bytes.iter().map(u8::to_ascii_lowercase).collect()
}

fn paths_overlap(left: &[u8], right: &[u8]) -> bool {
    left == right
        || left
            .strip_prefix(right)
            .is_some_and(|tail| tail.starts_with(b"/"))
        || right
            .strip_prefix(left)
            .is_some_and(|tail| tail.starts_with(b"/"))
}

fn nul_entries(bytes: &[u8]) -> Vec<&[u8]> {
    bytes
        .split(|byte| *byte == 0)
        .filter(|entry| !entry.is_empty())
        .collect()
}

fn parent_is_symlink(root: &Path, path: &[u8]) -> bool {
    let components: Vec<_> = path.split(|byte| *byte == b'/').collect();
    let mut prefix = root.to_path_buf();
    for component in components.iter().take(components.len().saturating_sub(1)) {
        prefix.push(path_os(component));
        if std::fs::symlink_metadata(&prefix)
            .is_ok_and(|metadata| metadata.file_type().is_symlink())
        {
            return true;
        }
    }
    false
}

fn metadata_collision(root: &Path, path: &[u8], tracked: &[&[u8]]) -> bool {
    let components: Vec<_> = path.split(|byte| *byte == b'/').collect();
    let mut prefix = Vec::new();
    let mut full_path = root.to_path_buf();
    for (index, component) in components.iter().enumerate() {
        if !prefix.is_empty() {
            prefix.push(b'/');
        }
        prefix.extend_from_slice(component);
        let tracked_path = tracked.contains(&prefix.as_slice())
            || tracked.iter().any(|entry| {
                entry
                    .strip_prefix(prefix.as_slice())
                    .is_some_and(|tail| tail.starts_with(b"/"))
            });
        full_path.push(path_os(component));
        if std::fs::symlink_metadata(&full_path).is_ok_and(|metadata| {
            (index + 1 < components.len() && metadata.file_type().is_symlink()) || !tracked_path
        }) {
            return true;
        }
    }
    false
}

#[cfg(unix)]
fn path_os(bytes: &[u8]) -> OsString {
    use std::os::unix::ffi::OsStringExt;
    OsString::from_vec(bytes.to_vec())
}

#[cfg(not(unix))]
fn path_os(bytes: &[u8]) -> OsString {
    OsString::from(String::from_utf8_lossy(bytes).into_owned())
}
