//! `objects/info/alternates`, parsed once, where it is read, into a type that holds only what
//! Git and restack read the same way.
//!
//! Git reads the file as C text: a NUL ends it, a line is a path as written (nothing is trimmed,
//! a carriage return is part of the name), a line that starts with `#` is a comment and an empty
//! line is skipped. A path resolver reads a NUL as an ordinary byte, so the two disagree about
//! any line that has one. [`Alternates::read`] therefore refuses what the two could read
//! differently: a NUL or a carriage return anywhere (see [`super::untrusted::is_plain`]),
//! leading or trailing whitespace, a quoted line, and a file that is not UTF-8. Containment and
//! recursion take an [`Alternate`] and nothing else.

use std::path::{Path, PathBuf};

use super::{
    program_path::canonical,
    untrusted::{is_plain, read_text},
};

/// One line of an alternates file that passed [`Alternates::read`].
#[derive(Debug)]
pub(super) struct Alternate(String);

impl Alternate {
    /// The directory this line names for the object directory `objects`, canonical.
    pub(super) fn resolve(&self, objects: &Path) -> PathBuf {
        canonical(&objects.join(&self.0))
    }
}

/// The alternates of one object directory.
#[derive(Debug)]
pub(super) struct Alternates(Vec<Alternate>);

impl Alternates {
    /// The alternates of `objects`, none when it has no `info/alternates`.
    ///
    /// # Errors
    ///
    /// Returns the refusal text, naming the file, when it cannot be read, is not UTF-8, holds a
    /// NUL or a carriage return, or has a line with leading or trailing whitespace or a quote.
    pub(super) fn read(objects: &Path) -> Result<Self, String> {
        let file = objects.join("info/alternates");
        let Some(text) = read_text(&file)? else {
            return Ok(Self(Vec::new()));
        };
        let refuse = |why: &str| format!("{} holds {why}; restack refuses it", file.display());
        if !is_plain(&text) {
            return Err(refuse("a NUL or carriage return"));
        }
        let mut lines = Vec::new();
        for line in text.split('\n') {
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if line.starts_with(char::is_whitespace) || line.ends_with(char::is_whitespace) {
                return Err(refuse("a line with leading or trailing whitespace"));
            }
            if line.starts_with('"') {
                return Err(refuse("a quoted alternate"));
            }
            lines.push(Alternate(line.to_owned()));
        }
        Ok(Self(lines))
    }

    pub(super) fn iter(&self) -> impl Iterator<Item = &Alternate> {
        self.0.iter()
    }
}
