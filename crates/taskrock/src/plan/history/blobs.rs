use std::io::{self, Write as _};
use std::path::Path;
use std::process::{Output, Stdio};

use crate::plan::files::portable_relative;

use super::{HEAD_FILE, git, git_error};

pub(super) struct Entry {
    pub file: String,
    blob: Result<String, &'static str>,
}

pub(super) type Text = Result<String, &'static str>;

pub(super) fn tree(root: &Path, revision: &str) -> io::Result<Vec<Entry>> {
    let output = git(root)
        .args(["ls-tree", "-rzt", revision, "--", HEAD_FILE, "items"])
        .output()?;
    if !output.status.success() {
        return Err(git_error(&output));
    }
    let mut entries = Vec::new();
    for raw in output
        .stdout
        .split(|&byte| byte == 0)
        .filter(|raw| !raw.is_empty())
    {
        let (metadata, file) = split(raw, b'\t')?;
        let directory = metadata.starts_with(b"040000 ");
        if file == b"items" && !directory {
            entries.push(Entry {
                file: "items".to_owned(),
                blob: Err("old items path was not a directory"),
            });
        } else if file == HEAD_FILE.as_bytes() || (is_item(file) && !directory) {
            entries.push(entry(metadata, file)?);
        }
    }
    Ok(entries)
}

fn is_item(file: &[u8]) -> bool {
    let Some(path) = file.strip_prefix(b"items/") else {
        return false;
    };
    let mut components = path.rsplit(|&byte| byte == b'/');
    components
        .next()
        .is_some_and(|name| name.len() > 3 && name.ends_with(b".md"))
        && components.all(|part| !matches!(part.first(), Some(b'.' | b'_')))
}

fn entry(metadata: &[u8], file: &[u8]) -> io::Result<Entry> {
    let Ok(file) = std::str::from_utf8(file) else {
        let mut display = String::new();
        for chunk in file.utf8_chunks() {
            display.push_str(chunk.valid());
            display.extend(chunk.invalid().escape_ascii().map(char::from));
        }
        return Ok(Entry {
            file: display,
            blob: Err("old path is not UTF-8"),
        });
    };
    let metadata = std::str::from_utf8(metadata).map_err(io::Error::other)?;
    let mut fields = metadata.split_ascii_whitespace();
    let (Some(mode), Some(kind), Some(hash)) = (fields.next(), fields.next(), fields.next()) else {
        return Err(invalid());
    };
    let blob = if !portable_relative(file) {
        Err("old path is not portable")
    } else if !matches!((mode, kind), ("100644" | "100755", "blob")) {
        Err("old path was not a regular file")
    } else {
        Ok(hash.to_owned())
    };
    Ok(Entry {
        file: file.to_owned(),
        blob,
    })
}

pub(super) fn read(root: &Path, entries: &[Entry]) -> io::Result<Vec<Text>> {
    let mut child = git(root)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut input = child.stdin.take().ok_or_else(invalid)?;
    let output = std::thread::scope(|scope| -> io::Result<Output> {
        let write = scope.spawn(move || -> io::Result<()> {
            for hash in entries.iter().filter_map(|entry| entry.blob.as_ref().ok()) {
                writeln!(input, "{hash}")?;
            }
            Ok(())
        });
        let output = child.wait_with_output()?;
        if !output.status.success() {
            return Err(git_error(&output));
        }
        write.join().map_err(|_| invalid())??;
        Ok(output)
    })?;
    decode(&output.stdout, entries)
}

fn decode(mut bytes: &[u8], entries: &[Entry]) -> io::Result<Vec<Text>> {
    let mut result = Vec::with_capacity(entries.len());
    for entry in entries {
        let expected = match &entry.blob {
            Ok(hash) => hash,
            Err(reason) => {
                result.push(Err(*reason));
                continue;
            }
        };
        let (header, payload) = split(bytes, b'\n')?;
        let header = std::str::from_utf8(header).map_err(io::Error::other)?;
        let mut fields = header.split_ascii_whitespace();
        match (fields.next(), fields.next(), fields.next()) {
            (Some(hash), Some("missing"), None) if hash == expected => {
                result.push(Err("old Git blob is missing"));
                bytes = payload;
            }
            (Some(hash), Some("blob"), Some(size)) if hash == expected => {
                let size = size.parse::<usize>().map_err(io::Error::other)?;
                let (text, remainder) = payload.split_at_checked(size).ok_or_else(invalid)?;
                result.push(String::from_utf8(text.to_vec()).map_err(|_| "old blob is not UTF-8"));
                bytes = remainder.strip_prefix(b"\n").ok_or_else(invalid)?;
            }
            _ => return Err(invalid()),
        }
    }
    if !bytes.is_empty() {
        return Err(invalid());
    }
    Ok(result)
}

fn split(bytes: &[u8], delimiter: u8) -> io::Result<(&[u8], &[u8])> {
    let offset = bytes
        .iter()
        .position(|&byte| byte == delimiter)
        .ok_or_else(invalid)?;
    let (field, rest) = bytes.split_at_checked(offset).ok_or_else(invalid)?;
    Ok((field, rest.strip_prefix(&[delimiter]).ok_or_else(invalid)?))
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "could not read the previous Git tree",
    )
}
