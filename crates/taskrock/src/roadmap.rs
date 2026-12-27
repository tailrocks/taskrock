//! Write an offline snapshot of one checked Markdown plan.

use std::path::Path;
use std::time::SystemTime;

use crate::{error::Error, plan, scratch};

const TEMPLATE: &str = include_str!("roadmap/template.html");

pub(super) fn run(path: &Path) -> Result<u8, Error> {
    let check = plan::check(path, SystemTime::now());
    if check.exit_code() != 0 {
        eprintln!("{}", check.text());
        return Ok(check.exit_code());
    }
    let failure = |message: String| Error::Draft {
        file: path.join("ROADMAP.html").display().to_string(),
        message,
    };
    let mut report: serde_json::Value =
        serde_json::from_str(&check.json()?).map_err(|err| failure(err.to_string()))?;
    if report["schema_version"] != 2 || report["complete"] != true {
        return Err(failure("expected a complete version 2 report".into()));
    }
    let items = report["items"]
        .as_array_mut()
        .ok_or_else(|| failure("missing plan items".into()))?;
    for item in items
        .iter_mut()
        .filter_map(serde_json::Value::as_object_mut)
    {
        item.remove("engines");
        item.remove("schemas");
    }
    let source = serde_json::to_string_pretty(&report).map_err(|err| failure(err.to_string()))?;
    let page = TEMPLATE.replacen("__REPORT__", &escape(&source), 1);
    let file = scratch::write_atomic(path, "ROADMAP.html", &page)
        .map_err(|err| failure(err.to_string()))?;
    println!("{}", file.display());
    Ok(0)
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
