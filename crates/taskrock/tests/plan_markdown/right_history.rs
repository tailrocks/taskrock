use serde_json::{Value, json};

use super::collection::{Entry, assert_none, collection, put, report, stages};
use super::history::{git, save};
use super::{TestResult, cli, folder, write};

#[test]
fn every_right_change_passes() -> TestResult {
    let mut wrong = Vec::new();
    for change in collection()?.right_changes {
        for (stage, report) in stages(&change)? {
            if report["complete"] != true || report["history"] != "checked" {
                wrong.push(format!("{}, {stage}: {}", change.why, report["findings"]));
            }
        }
    }
    assert_none("right changes refused", &wrong);
    Ok(())
}

#[test]
fn every_repair_of_a_broken_baseline_passes_and_names_the_file() -> TestResult {
    let mut wrong = Vec::new();
    for case in collection()?.repairs {
        let (key, kind, extra) = case.before.first().ok_or("a repair needs a broken file")?;
        let scratch = folder()?;
        let root = scratch.path();
        put(
            root,
            &[
                ("T", "Task", ""),
                (key.as_str(), kind.as_str(), extra.as_str()),
            ],
        )?;
        save(root)?;
        git(root, &["update-ref", "refs/remotes/origin/main", "HEAD"])?;
        put(
            root,
            &[("T", "Task", ""), ("M", "Milestone", "tracks = \"T\"")],
        )?;
        let file = match key.as_str() {
            "PLAN" => "PLAN.md".to_owned(),
            key => format!("items/{key}.md"),
        };
        for stage in 0..3 {
            let report = report(root)?;
            if report["complete"] != true
                || report["history"] != "incomplete"
                || !named(&report, &file)
            {
                wrong.push(format!("{}, {stage} commits later: {report:#}", case.why));
            }
            save(root)?;
        }
    }
    assert_none("repairs refused", &wrong);
    Ok(())
}

fn named(report: &Value, file: &str) -> bool {
    report["findings"].as_array().is_some_and(|findings| {
        findings.iter().any(|finding| {
            finding["rule"] == "history-read"
                && finding["severity"] == "warning"
                && finding["source"]["file"] == file
        })
    })
}

#[test]
fn an_unreadable_baseline_is_named_in_a_successful_text_report() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    put(root, &[("T", "Task", "deadline = \"")])?;
    save(root)?;
    put(root, &[("T", "Task", "")])?;
    let output = cli(root, &[])?;
    let text = String::from_utf8(output.stdout)?;
    assert_eq!(output.status.code(), Some(0), "{text}");
    assert!(text.starts_with("OK 2 items\n"), "{text}");
    assert!(
        text.contains("items/T.md:1 [history-read] warning: "),
        "{text}"
    );
    Ok(())
}

#[test]
fn a_first_commit_is_checked_with_or_without_older_history() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    put(
        root,
        &[("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]")],
    )?;
    git(root, &["init", "--quiet"])?;
    assert_eq!(report(root)?["history"], "unavailable");
    save(root)?;
    let first = report(root)?;
    assert_eq!(
        (&first["complete"], &first["history"]),
        (&json!(true), &json!("checked"))
    );

    let outer = folder()?;
    let nested = outer.path().join("docs/fair");
    write(outer.path(), "notes.txt", "Paper order")?;
    save(outer.path())?;
    git(
        outer.path(),
        &["update-ref", "refs/remotes/origin/main", "HEAD"],
    )?;
    std::fs::create_dir_all(nested.join("items"))?;
    put(&nested, &[("T", "Task", "deadline = \"@feb\"")])?;
    assert_eq!(report(&nested)?["complete"], true);
    save(outer.path())?;
    let first = report(&nested)?;
    assert_eq!(
        (&first["complete"], &first["history"]),
        (&json!(true), &json!("checked"))
    );
    Ok(())
}

#[test]
fn a_merge_commit_is_a_baseline_from_either_side() -> TestResult {
    for swapped in [false, true] {
        let scratch = folder()?;
        let root = scratch.path();
        put(root, &[("T", "Task", "deadline = \"@jan\"")])?;
        save(root)?;
        let base = git(root, &["rev-parse", "HEAD"])?;
        put(
            root,
            &[("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]")],
        )?;
        save(root)?;
        let moved = git(root, &["rev-parse", "HEAD"])?;
        git(root, &["update-ref", "HEAD", &base])?;
        put(
            root,
            &[("T", "Task", "deadline = \"@jan\""), ("U", "Task", "")],
        )?;
        save(root)?;
        let added = git(root, &["rev-parse", "HEAD"])?;
        let merged: &[Entry] = &[
            ("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]"),
            ("U", "Task", ""),
        ];
        put(root, merged)?;
        git(root, &["add", "."])?;
        let tree = git(root, &["write-tree"])?;
        let (first, second) = if swapped {
            (&added, &moved)
        } else {
            (&moved, &added)
        };
        let merge = git(
            root,
            &[
                "commit-tree",
                &tree,
                "-m",
                "Merge",
                "-p",
                first,
                "-p",
                second,
            ],
        )?;
        git(root, &["update-ref", "HEAD", &merge])?;
        assert_eq!(report(root)?["complete"], true, "{:#}", report(root)?);
        git(root, &["update-ref", "refs/remotes/origin/main", &merge])?;
        put(
            root,
            &[
                (
                    "T",
                    "Task",
                    "deadline = \"@mar\"\nmoves = [<jan to feb>, <feb to mar>]",
                ),
                ("U", "Task", ""),
            ],
        )?;
        save(root)?;
        let next = report(root)?;
        assert_eq!(
            (&next["complete"], &next["history"]),
            (&json!(true), &json!("checked"))
        );
    }
    Ok(())
}
