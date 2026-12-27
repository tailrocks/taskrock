//! Read a local Markdown plan and derive its offline check report.

mod files;
mod graph;
mod history;
mod model;
mod parse;
mod report;
mod schema;
mod time;
mod validate;

use std::path::Path;
use std::time::SystemTime;

use self::report::Report;
use crate::error::Error;

/// Check whether a directory has a Markdown plan head, including broken links.
///
/// # Errors
/// Returns a draft error if the head cannot be inspected.
pub fn present(root: &Path) -> Result<bool, Error> {
    match files::present(root, "PLAN.md") {
        Ok(present) => Ok(present),
        Err(error) => Err(Error::Draft {
            file: root.display().to_string(),
            message: error.to_string(),
        }),
    }
}

/// The result of reading a Markdown plan, including any findings.
#[derive(Debug)]
pub struct Check(Report);

impl Check {
    /// The versioned, machine-readable report.
    ///
    /// # Errors
    /// Returns a draft error if the report cannot be serialized.
    pub fn json(&self) -> Result<String, Error> {
        self.0.json().map_err(|error| Error::Draft {
            file: "PLAN.md".to_owned(),
            message: format!("cannot encode the check report as JSON: {error}"),
        })
    }

    /// The findings or a short success summary.
    #[must_use]
    pub fn text(&self) -> String {
        self.0.text()
    }

    pub(crate) fn has_findings(&self) -> bool {
        self.0.has_findings()
    }

    /// Zero when the report is complete, one when any rule failed.
    #[must_use]
    pub fn exit_code(&self) -> u8 {
        u8::from(!self.0.complete)
    }
}

/// Read and check a Markdown plan against the supplied clock.
#[must_use]
pub fn check(root: &Path, now: SystemTime) -> Check {
    Check(report::check(root, now))
}
