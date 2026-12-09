//! Something that runs the `gh` command.

mod fake;

pub use fake::FakeGh;

use std::io::Write as _;
use std::process::Stdio;
use std::sync::{Arc, OnceLock};

use crate::error::Error;
use crate::pr::restack::Sealed;

#[cfg(test)]
mod tests;

/// Something that runs the `gh` command.
pub trait Gh {
    /// Runs `gh` with these arguments. `input` is written to standard input.
    /// Returns standard output.
    ///
    /// # Errors
    ///
    /// Returns [`Error::Gh`] when `gh` fails.
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, Error>;
}

/// Runs the real `gh` program.
#[derive(Debug, Clone)]
pub struct RealGh {
    /// How many times a call is repeated after a rate limit.
    pub retries: u32,
    /// How long to wait before a repeat.
    pub wait: std::time::Duration,
    /// The sealed environment `gh` runs with, built from this process before the first call.
    sealed: Option<Arc<OnceLock<Result<Sealed, String>>>>,
}

impl RealGh {
    /// Run `gh` through the sealed environment of the work tree this process is in: a `PATH`
    /// checked once, the absolute `gh` it names, and no other variable than the sealed ones.
    #[must_use]
    pub fn sealed(mut self) -> Self {
        self.sealed = Some(Arc::default());
        self
    }

    fn environment(&self) -> Result<Option<&Sealed>, Error> {
        self.sealed
            .as_deref()
            .map(|cell| {
                cell.get_or_init(Sealed::inherited)
                    .as_ref()
                    .map_err(|why| Error::Refused(why.clone()))
            })
            .transpose()
    }
}

impl Default for RealGh {
    fn default() -> Self {
        Self {
            retries: 5,
            wait: std::time::Duration::from_secs(60),
            sealed: None,
        }
    }
}

impl Gh for RealGh {
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, Error> {
        let sealed = self.environment()?;
        let mut left = self.retries;
        loop {
            let output = run_once(args, input, sealed);
            match output {
                Ok(stdout) => return Ok(stdout),
                Err((stderr, stdout)) => {
                    let slow = stderr.to_lowercase();
                    let limited =
                        slow.contains("rate limit") || slow.contains("unknown owner type");
                    if limited && left > 0 {
                        left -= 1;
                        std::thread::sleep(self.wait);
                    } else {
                        return Err(Error::Gh {
                            args: args.join(" "),
                            stderr: stderr.trim().to_owned(),
                            stdout,
                        });
                    }
                }
            }
        }
    }
}

/// One call. A failure is the standard error and the standard output.
fn run_once(
    args: &[&str],
    input: Option<&str>,
    sealed: Option<&Sealed>,
) -> Result<String, (String, String)> {
    let failed = |message: String| (message, String::new());
    let mut command = match sealed {
        Some(sealed) => {
            let mut command = std::process::Command::new(sealed.program("gh").map_err(failed)?);
            command
                .env_clear()
                .envs(sealed.vars())
                .current_dir(sealed.empty());
            command
        }
        None => std::process::Command::new("gh"),
    };
    let mut child = command
        .args(args)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| failed(error.to_string()))?;
    if let Some(text) = input {
        child
            .stdin
            .as_mut()
            .ok_or_else(|| failed("gh has no standard input".to_owned()))?
            .write_all(text.as_bytes())
            .map_err(|error| failed(error.to_string()))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|error| failed(error.to_string()))?;
    if output.status.success() {
        String::from_utf8(output.stdout).map_err(|error| failed(error.to_string()))
    } else {
        Err((
            String::from_utf8_lossy(&output.stderr).into_owned(),
            String::from_utf8_lossy(&output.stdout).into_owned(),
        ))
    }
}
