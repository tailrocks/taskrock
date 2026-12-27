use std::io::{self, Write as _};
use std::path::Path;
use std::process::{Output, Stdio};

use super::{HEAD_FILE, git, git_error, is_item};

pub(super) fn tree(root: &Path, revision: &str) -> io::Result<Vec<(String, String)>> {
    let output = git(root)
        .args(["ls-tree", "-rz", revision, "--", HEAD_FILE, "items"])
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
        let entry = std::str::from_utf8(raw).map_err(io::Error::other)?;
        let Some((metadata, file)) = entry.split_once('\t') else {
            return Err(invalid());
        };
        if file == HEAD_FILE || is_item(file) {
            let mut fields = metadata.split_ascii_whitespace();
            match (fields.next(), fields.next(), fields.next()) {
                (Some("100644" | "100755"), Some("blob"), Some(hash)) => {
                    entries.push((file.to_owned(), hash.to_owned()));
                }
                _ => return Err(invalid()),
            }
        }
    }
    Ok(entries)
}

pub(super) fn read(root: &Path, entries: &[(String, String)]) -> io::Result<Vec<String>> {
    let mut child = git(root)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut input = child.stdin.take().ok_or_else(invalid)?;
    let output = std::thread::scope(|scope| -> io::Result<Output> {
        let write = scope.spawn(move || -> io::Result<()> {
            for (_, hash) in entries {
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

fn decode(mut bytes: &[u8], entries: &[(String, String)]) -> io::Result<Vec<String>> {
    let mut result = Vec::with_capacity(entries.len());
    for (_, expected) in entries {
        let header_end = bytes
            .iter()
            .position(|&byte| byte == b'\n')
            .ok_or_else(invalid)?;
        let (header, payload) = bytes.split_at_checked(header_end).ok_or_else(invalid)?;
        let header = std::str::from_utf8(header).map_err(io::Error::other)?;
        let mut fields = header.split_ascii_whitespace();
        let (Some(hash), Some("blob"), Some(size)) = (fields.next(), fields.next(), fields.next())
        else {
            return Err(invalid());
        };
        if hash != expected {
            return Err(invalid());
        }
        let size = size.parse::<usize>().map_err(io::Error::other)?;
        let payload = payload.strip_prefix(b"\n").ok_or_else(invalid)?;
        let (text, remainder) = payload.split_at_checked(size).ok_or_else(invalid)?;
        result.push(
            std::str::from_utf8(text)
                .map_err(io::Error::other)?
                .to_owned(),
        );
        bytes = remainder.strip_prefix(b"\n").ok_or_else(invalid)?;
    }
    if !bytes.is_empty() {
        return Err(invalid());
    }
    Ok(result)
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "could not read the previous Git tree",
    )
}
