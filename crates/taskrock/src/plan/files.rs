use std::collections::BTreeMap;
use std::fs::{self, FileType};
use std::io;
use std::path::{Component, Path};

use super::model::{Findings, Item, Plan, error};
use super::parse;

pub(super) fn present(root: &Path, name: &str) -> io::Result<bool> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(problem)
            if matches!(
                problem.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            return Ok(false);
        }
        Err(problem) => return Err(problem),
    };
    for entry in entries {
        if entry?.file_name() == name {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) fn read(root: &Path, out: &mut Findings) -> (Option<Plan>, Vec<Item>) {
    if !root
        .symlink_metadata()
        .is_ok_and(|metadata| metadata.is_dir())
    {
        error(
            out,
            "PLAN.md",
            1,
            "path",
            "the plan root must be an ordinary directory",
        );
        return (None, Vec::new());
    }
    match present(root, "plan.toml") {
        Ok(false) => {}
        Ok(true) => {
            error(
                out,
                "PLAN.md",
                1,
                "mixed-root",
                "PLAN.md and plan.toml cannot share a root",
            );
            return (None, Vec::new());
        }
        Err(problem) => error(out, "plan.toml", 1, "read", problem),
    }
    let plan = match present(root, "PLAN.md") {
        Ok(true) => {
            read_file(root, "PLAN.md", out).and_then(|text| parse::plan("PLAN.md", &text, out))
        }
        Ok(false) => {
            error(
                out,
                "PLAN.md",
                1,
                "path",
                "the plan needs a file named PLAN.md",
            );
            None
        }
        Err(problem) => {
            error(out, "PLAN.md", 1, "read", problem);
            None
        }
    };
    let names = item_names(root, out);
    let items = names
        .iter()
        .filter_map(|name| {
            let text = read_file(root, name, out)?;
            parse::item(name, &text, out)
        })
        .collect();
    (plan, items)
}

pub(super) fn portable_relative(file: &str) -> bool {
    !file.is_empty()
        && file
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && !file.contains(['\\', ':', '\0'])
        && Path::new(file)
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

pub(super) fn read_file(root: &Path, file: &str, out: &mut Findings) -> Option<String> {
    if !portable_relative(file) {
        error(out, file, 1, "path", "expected a path within the plan");
        return None;
    }
    let path = root.join(file);
    match read_regular(root, file) {
        Ok(()) => match fs::read_to_string(path) {
            Ok(text) => Some(text),
            Err(problem) => {
                error(out, file, 1, "read", problem);
                None
            }
        },
        Err(problem) => {
            error(out, file, 1, "path", problem);
            None
        }
    }
}

fn read_regular(root: &Path, file: &str) -> io::Result<()> {
    let mut path = root.to_path_buf();
    let mut parts = file.split('/').peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        let kind = path.symlink_metadata()?.file_type();
        if (parts.peek().is_some() && !kind.is_dir()) || (parts.peek().is_none() && !kind.is_file())
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "expected an ordinary file with no symlink components",
            ));
        }
    }
    Ok(())
}

fn item_names(root: &Path, out: &mut Findings) -> Vec<String> {
    match present(root, "items") {
        Ok(true) => {}
        Ok(false) => {
            error(out, "items", 1, "path", "the plan needs an items directory");
            return Vec::new();
        }
        Err(problem) => {
            error(out, "items", 1, "read", problem);
            return Vec::new();
        }
    }
    match root.join("items").symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => {
            error(
                out,
                "items",
                1,
                "path",
                "items must be an ordinary directory",
            );
            return Vec::new();
        }
        Err(problem) => {
            error(out, "items", 1, "read", problem);
            return Vec::new();
        }
    }
    let mut pending = vec!["items".to_owned()];
    let mut seen = BTreeMap::new();
    let mut names = Vec::new();
    while let Some(dir) = pending.pop() {
        for (name, kind) in entries(root, &dir, out) {
            if kind.is_symlink() {
                error(out, &name, 1, "path", "symlinks are not allowed");
                continue;
            }
            let hidden = name
                .rsplit('/')
                .next()
                .is_some_and(|part| part.starts_with(['.', '_']));
            if kind.is_dir() && hidden {
                continue;
            }
            if !kind.is_dir() && !item_extension(&name, out) {
                continue;
            }
            if let Some(other) = seen.insert(name.to_lowercase(), name.clone()) {
                error(
                    out,
                    &name,
                    1,
                    "name-collision",
                    format_args!("path collides with {other}"),
                );
            }
            if kind.is_dir() {
                pending.push(name);
            } else if kind.is_file() {
                names.push(name);
            } else {
                error(out, &name, 1, "path", "expected an ordinary Markdown file");
            }
        }
    }
    names.sort_unstable();
    names
}

fn item_extension(name: &str, out: &mut Findings) -> bool {
    let extension = Path::new(name).extension().and_then(|part| part.to_str());
    if extension == Some("md") {
        return true;
    }
    if extension.is_some_and(|part| {
        part.eq_ignore_ascii_case("md") || part.eq_ignore_ascii_case("markdown")
    }) {
        error(
            out,
            name,
            1,
            "item-extension",
            "use the exact .md extension",
        );
    }
    false
}

fn entries(root: &Path, dir: &str, out: &mut Findings) -> Vec<(String, FileType)> {
    let entries = match fs::read_dir(root.join(dir)) {
        Ok(entries) => entries,
        Err(problem) => {
            error(out, dir, 1, "read", problem);
            return Vec::new();
        }
    };
    let mut names = Vec::new();
    for entry in entries {
        let result = entry.and_then(|entry| Ok((entry.file_name(), entry.file_type()?)));
        match result {
            Ok((name, kind)) => {
                if let Some(name) = name.to_str().filter(|name| portable_relative(name)) {
                    names.push((format!("{dir}/{name}"), kind));
                } else {
                    error(
                        out,
                        dir,
                        1,
                        "path",
                        "item paths must have portable UTF-8 names",
                    );
                }
            }
            Err(problem) => error(out, dir, 1, "read", problem),
        }
    }
    names.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    names
}
