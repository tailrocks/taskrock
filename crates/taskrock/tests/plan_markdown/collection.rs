use std::fmt::Write as _;
use std::path::Path;

use serde::Deserialize;
use serde_json::Value;

use super::history::{git, save};
use super::{BODY, HEAD, TestResult, at, folder, json, write};

const NOW: u64 = 1_802_152_800;

const DATES: [(&str, &str); 4] = [
    ("jan", "2027-01-20T16:00:00+07:00"),
    ("feb", "2027-02-20T16:00:00+07:00"),
    ("mar", "2027-03-20T16:00:00+07:00"),
    ("apr", "2027-04-20T16:00:00+07:00"),
];

/// Key, type and extra front matter. `@feb` stands for a date and `<jan to feb>`
/// for a recorded move. The type `Raw` takes the third part as the whole file.
pub(super) type Entry = (&'static str, &'static str, &'static str);

/// The cases of `fixtures/plan-markdown/collection.toml`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Collection {
    pub right_plans: Vec<Case>,
    pub right_changes: Vec<Case>,
    pub repairs: Vec<Case>,
    pub wrong_plans: Vec<Case>,
    pub wrong_changes: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Case {
    pub why: String,
    #[serde(default)]
    pub rule: String,
    #[serde(default)]
    pub before: Vec<(String, String, String)>,
    #[serde(default)]
    pub after: Vec<(String, String, String)>,
}

pub(super) fn collection() -> TestResult<Collection> {
    Ok(toml::from_str(include_str!(
        "../../fixtures/plan-markdown/collection.toml"
    ))?)
}

pub(super) fn put<S: AsRef<str>>(root: &Path, entries: &[(S, S, S)]) -> TestResult {
    std::fs::remove_dir_all(root.join("items"))?;
    std::fs::create_dir(root.join("items"))?;
    write(root, "PLAN.md", HEAD)?;
    write(root, "items/P.md", &text("P", "Project", ""))?;
    for (key, kind, extra) in entries {
        let (key, kind, extra) = (key.as_ref(), kind.as_ref(), extra.as_ref());
        let file = match key {
            "PLAN" => "PLAN.md".to_owned(),
            key => format!("items/{key}.md"),
        };
        write(root, &file, &text(key, kind, extra))?;
    }
    Ok(())
}

fn text(key: &str, kind: &str, extra: &str) -> String {
    let mut extra = extra.to_owned();
    for (index, (from, start)) in DATES.iter().enumerate() {
        extra = extra.replace(&format!("@{from}"), start);
        for (to, end) in DATES {
            extra = extra.replace(
                &format!("<{from} to {to}>"),
                &format!(
                    "{{from=\"{start}\", to=\"{end}\", at=\"2027-01-0{}T09:00:00Z\", by=\"person:editor\", reason=\"Wait for paper\"}}",
                    index + 1
                ),
            );
        }
    }
    if kind == "Raw" {
        return extra;
    }
    let mut head = format!("key = \"{key}\"\ntitle = \"Print {key}\"\nconfidence = \"at-risk\"\n");
    for (name, value) in [("type", kind), ("status", "planned"), ("parent", "P")] {
        let given = extra
            .lines()
            .take_while(|line| !line.starts_with('['))
            .any(|line| line.starts_with(&format!("{name} = ")));
        if !given && !value.is_empty() && (name, kind) != ("parent", "Project") {
            let _written = writeln!(head, "{name} = \"{value}\"");
        }
    }
    let body = if extra.starts_with("status = \"done\"") {
        BODY.replace("- [ ]", "- [x]")
    } else {
        BODY.to_owned()
    };
    format!("+++\n{head}{extra}\n+++\n\n{body}")
}

pub(super) fn report(root: &Path) -> TestResult<Value> {
    json(root, at(NOW))
}

pub(super) fn plan(entries: &[(String, String, String)]) -> TestResult<Value> {
    let scratch = folder()?;
    put(scratch.path(), entries)?;
    report(scratch.path())
}

/// Checks the change in the worktree, in its own commit, and two commits later
/// while `origin/main` still holds the tree before it.
pub(super) fn stages(change: &Case) -> TestResult<Vec<(&'static str, Value)>> {
    let scratch = folder()?;
    let root = scratch.path();
    put(root, &change.before)?;
    save(root)?;
    git(root, &["update-ref", "refs/remotes/origin/main", "HEAD"])?;
    put(root, &change.after)?;
    let mut reports = vec![("in the worktree", report(root)?)];
    save(root)?;
    reports.push(("committed", report(root)?));
    save(root)?;
    save(root)?;
    reports.push(("against an old origin/main", report(root)?));
    Ok(reports)
}

pub(super) fn refused(report: &Value, rule: &str) -> bool {
    report["complete"] == false
        && report["findings"].as_array().is_some_and(|findings| {
            findings
                .iter()
                .any(|finding| finding["rule"] == rule && finding["severity"] == "error")
        })
}

pub(super) fn assert_none(kind: &str, wrong: &[String]) {
    assert!(
        wrong.is_empty(),
        "{} {kind}:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}
