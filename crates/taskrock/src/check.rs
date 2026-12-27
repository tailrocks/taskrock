//! Dispatch the offline check command by input format.

use std::path::Path;

use crate::{config, draft, error, plan};

pub(crate) fn run(
    path: &Path,
    json: bool,
    coverage: bool,
    config: Option<&Path>,
) -> Result<u8, error::Error> {
    if plan::present(path)? {
        if coverage || config.is_some() {
            return Err(error::Error::Config(
                "--coverage and --config are for legacy drafts".to_owned(),
            ));
        }
        let report = plan::check(path, std::time::SystemTime::now());
        let text = if json { report.json()? } else { report.text() };
        println!("{text}");
        return Ok(report.exit_code());
    }
    if json {
        return Err(error::Error::Config(
            "--json requires a PLAN.md folder".to_owned(),
        ));
    }
    let text = legacy(path, coverage, config)?;
    println!("{text}");
    Ok(0)
}

fn legacy(path: &Path, coverage: bool, config_file: Option<&Path>) -> Result<String, error::Error> {
    if path.is_file() {
        return config::check::run(path);
    }
    let config = match config_file {
        Some(file) => config::parse::read(file)?,
        None => config::default(),
    };
    if coverage {
        draft::coverage::run(path, &config)
    } else {
        draft::check::run(path, &config)
    }
}
