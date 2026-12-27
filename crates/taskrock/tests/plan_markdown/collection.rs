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
/// for a recorded move, `<jan to feb on 3>` for one recorded on that day. The type
/// `Raw` takes the third part as the whole file.
pub(super) type Entry = (&'static str, &'static str, &'static str);

type Written = (String, String, String);

/// The cases of `fixtures/plan-markdown/collection.toml`. Every input is written
/// out there: a case that lacks one is refused, never read as an empty plan.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Collection {
    pub right_plans: Vec<RightPlan>,
    pub right_changes: Vec<RightChange>,
    pub repairs: Vec<Repair>,
    pub wrong_plans: Vec<WrongPlan>,
    pub wrong_changes: Vec<WrongChange>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RightPlan {
    pub why: String,
    pub after: Vec<Written>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RightChange {
    pub why: String,
    pub before: Vec<Written>,
    pub after: Vec<Written>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Repair {
    pub why: String,
    pub before: [Written; 1],
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct WrongPlan {
    pub why: String,
    pub rule: String,
    pub after: Vec<Written>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct WrongChange {
    pub why: String,
    pub rule: String,
    pub before: Vec<Written>,
    pub after: Vec<Written>,
}

#[test]
fn a_case_without_an_input_is_refused() {
    fn problem<T: serde::de::DeserializeOwned>(text: &str) -> String {
        toml::from_str::<T>(text)
            .err()
            .map_or_default(|problem| problem.to_string())
    }
    let wrong = "why = \"a\"\nrule = \"move\"\n";
    for (field, problem) in [
        ("after", problem::<RightPlan>("why = \"a\"")),
        ("before", problem::<RightChange>("why = \"a\"\nafter = []")),
        ("after", problem::<RightChange>("why = \"a\"\nbefore = []")),
        ("before", problem::<Repair>("why = \"a\"")),
        ("after", problem::<WrongPlan>(wrong)),
        ("rule", problem::<WrongPlan>("why = \"a\"\nafter = []")),
        (
            "before",
            problem::<WrongChange>(&format!("{wrong}after = []")),
        ),
        (
            "after",
            problem::<WrongChange>(&format!("{wrong}before = []")),
        ),
    ] {
        assert!(
            problem.contains(&format!("missing field `{field}`")),
            "{field}: {problem}"
        );
    }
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
            for (day, on) in std::iter::once((index + 1, String::new()))
                .chain((1..=9).map(|day| (day, format!(" on {day}"))))
            {
                extra = extra.replace(
                    &format!("<{from} to {to}{on}>"),
                    &format!(
                        "{{from=\"{start}\", to=\"{end}\", at=\"2027-01-0{day}T09:00:00Z\", by=\"person:editor\", reason=\"Wait for paper\"}}"
                    ),
                );
            }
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

pub(super) fn plan(entries: &[Written]) -> TestResult<Value> {
    let scratch = folder()?;
    put(scratch.path(), entries)?;
    report(scratch.path())
}

/// Checks the change in the worktree, in its own commit, and two commits later
/// while `origin/main` still holds the tree before it.
pub(super) fn stages(
    before: &[Written],
    after: &[Written],
) -> TestResult<Vec<(&'static str, Value)>> {
    let scratch = folder()?;
    let root = scratch.path();
    put(root, before)?;
    save(root)?;
    git(root, &["update-ref", "refs/remotes/origin/main", "HEAD"])?;
    put(root, after)?;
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
