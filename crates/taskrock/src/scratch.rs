//! Temporary folders that remove themselves.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(test)]
mod tests;
#[cfg(test)]
mod write_tests;

/// The number of the next folder of this process.
static NEXT: AtomicU64 = AtomicU64::new(0);
/// The number of the next temporary file of this process.
static NEXT_FILE: AtomicU64 = AtomicU64::new(0);

/// A temporary folder that removes itself, with its content, when it is dropped.
#[derive(Debug)]
pub struct Scratch {
    path: PathBuf,
}

impl Scratch {
    /// Makes the folder `taskrock-<prefix>-<process id>-<n>` in the temporary directory.
    ///
    /// A folder of that name that an old run left is skipped: the next `n` is tried.
    ///
    /// # Errors
    ///
    /// Returns the error of `std::fs::create_dir`, except for a name that is already taken.
    pub fn new(prefix: &str) -> std::io::Result<Self> {
        let tmp = std::env::temp_dir();
        loop {
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = tmp.join(format!("taskrock-{prefix}-{}-{n}", std::process::id()));
            match std::fs::create_dir(&path) {
                Ok(()) => return Ok(Self { path }),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
        }
    }

    /// The folder.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Writes `text` to the file `name` of the folder and returns the path of the file.
    ///
    /// # Errors
    ///
    /// Returns `ErrorKind::InvalidInput` if `name` has a path separator or is not a normal path
    /// component (empty, `.`, `..`), and an error if the file cannot be written or renamed into
    /// place.
    pub fn write(&self, name: &str, text: &str) -> std::io::Result<PathBuf> {
        write_atomic(&self.path, name, text)
    }
}

pub(crate) fn write_atomic(folder: &Path, name: &str, text: &str) -> std::io::Result<PathBuf> {
    // `components` drops a trailing `/` or `/.`, so separators are refused on the text.
    let first = Path::new(name).components().next();
    if name.contains(std::path::is_separator)
        || !matches!(first, Some(std::path::Component::Normal(_)))
    {
        return Err(std::io::Error::new(
            ErrorKind::InvalidInput,
            "file name must be one normal path component",
        ));
    }
    let path = folder.join(name);
    let (temporary, mut file) = loop {
        let n = NEXT_FILE.fetch_add(1, Ordering::Relaxed);
        let temporary = folder.join(format!(".taskrock-write-{}-{n}", std::process::id()));
        let mut options = std::fs::OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt as _;
            options.mode(0o600);
        }
        match options.write(true).create_new(true).open(&temporary) {
            Ok(file) => break (temporary, file),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    };
    let written =
        std::io::Write::write_all(&mut file, text.as_bytes()).and_then(|()| file.sync_all());
    // Close the handle before a rename or a cleanup: Windows cannot remove an open file.
    drop(file);
    let result = written.and_then(|()| std::fs::rename(&temporary, &path));
    if result.is_err() {
        drop(std::fs::remove_file(&temporary));
    }
    result?;
    Ok(path)
}

impl Drop for Scratch {
    /// Removes the folder. A folder that is already gone is fine: a test may remove it itself.
    fn drop(&mut self) {
        match std::fs::remove_dir_all(&self.path) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => eprintln!("taskrock: cannot remove {}: {error}", self.path.display()),
        }
    }
}
