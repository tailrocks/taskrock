use serde_json::{Value, json};

use super::collection::{Change, Entry, assert_none, put, report, stages};
use super::history::{git, save};
use super::{TestResult, cli, folder, write};

const REPAIRS: &[(&str, Entry)] = &[
    ("a TOML typo", ("T", "Task", "deadline = \"")),
    ("an item without a type", ("T", "", "")),
    (
        "an unquoted day without a time",
        ("T", "Task", "deadline = 2027-02-20"),
    ),
    ("a repeated TOML key", ("T", "Task", "title = \"Again\"")),
    (
        "a misspelt tracked task",
        ("M", "Milestone", "tracks = \"TT\""),
    ),
    (
        "a note without front matter",
        ("note", "Raw", "Paper is late.\n"),
    ),
    (
        "a repeated item key",
        ("copy", "Raw", "+++\nkey = \"T\"\ntype = \"Task\"\n+++\n"),
    ),
    (
        "a broken plan head",
        ("PLAN", "Raw", "+++\nversion = \n+++\nPrint.\n"),
    ),
];

const CHANGES: &[Change] = &[
    Change {
        why: "a readable date gets its quotes",
        before: &[("T", "Task", "deadline = @feb")],
        after: &[("T", "Task", "deadline = \"@feb\"")],
    },
    Change {
        why: "an unknown field is removed",
        before: &[("T", "Task", "bogus = 1\ndeadline = \"@feb\"")],
        after: &[("T", "Task", "deadline = \"@feb\"")],
    },
    Change {
        why: "a milestone starts tracking a task that moved before",
        before: &[
            ("M", "Milestone", "deadline = \"@feb\""),
            ("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]"),
        ],
        after: &[
            ("M", "Milestone", "tracks = \"T\""),
            ("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]"),
        ],
    },
    Change {
        why: "a milestone with its own moves starts tracking",
        before: &[
            (
                "M",
                "Milestone",
                "deadline = \"@feb\"\nmoves = [<jan to feb>]",
            ),
            ("T", "Task", "deadline = \"@feb\""),
        ],
        after: &[
            ("M", "Milestone", "tracks = \"T\""),
            ("T", "Task", "deadline = \"@feb\""),
        ],
    },
    Change {
        why: "a milestone switches between tasks with their own moves",
        before: &[
            ("M", "Milestone", "tracks = \"T\""),
            ("T", "Task", "deadline = \"@mar\"\nmoves = [<jan to mar>]"),
            ("U", "Task", "deadline = \"@mar\"\nmoves = [<feb to mar>]"),
        ],
        after: &[
            ("M", "Milestone", "tracks = \"U\""),
            ("T", "Task", "deadline = \"@mar\"\nmoves = [<jan to mar>]"),
            ("U", "Task", "deadline = \"@mar\"\nmoves = [<feb to mar>]"),
        ],
    },
    Change {
        why: "a milestone stops tracking and keeps the date",
        before: &[
            ("M", "Milestone", "tracks = \"T\""),
            ("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]"),
        ],
        after: &[
            ("M", "Milestone", "deadline = \"@feb\""),
            ("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]"),
        ],
    },
    Change {
        why: "a milestone stops tracking and records its move",
        before: &[
            ("M", "Milestone", "tracks = \"T\""),
            ("T", "Task", "deadline = \"@feb\""),
        ],
        after: &[
            (
                "M",
                "Milestone",
                "deadline = \"@mar\"\nmoves = [<feb to mar>]",
            ),
            ("T", "Task", "deadline = \"@feb\""),
        ],
    },
    Change {
        why: "the newly tracked task records the move",
        before: &[
            ("M", "Milestone", "deadline = \"@feb\""),
            ("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]"),
        ],
        after: &[
            ("M", "Milestone", "tracks = \"T\""),
            (
                "T",
                "Task",
                "deadline = \"@mar\"\nmoves = [<jan to feb>, <feb to mar>]",
            ),
        ],
    },
    Change {
        why: "an unscheduled milestone starts tracking an unscheduled task",
        before: &[("M", "Milestone", ""), ("T", "Task", "")],
        after: &[("M", "Milestone", "tracks = \"T\""), ("T", "Task", "")],
    },
    Change {
        why: "an item file gets a new name and its item a move",
        before: &[("T", "Task", "deadline = \"@jan\"")],
        after: &[(
            "renamed",
            "Raw",
            "+++\nkey = \"T\"\ntype = \"Task\"\ntitle = \"Fold\"\nstatus = \"planned\"\nconfidence = \"at-risk\"\nparent = \"P\"\ndeadline = \"@feb\"\nmoves = [<jan to feb>]\n+++\n## Done when\n- [ ] `make fold` prints 16.\n",
        )],
    },
    Change {
        why: "an item is retired",
        before: &[("T", "Task", "")],
        after: &[(
            "PLAN",
            "Raw",
            "+++\nversion = 1\nid = \"paper-fair\"\nzone = \"Asia/Bangkok\"\nretired_keys = [\"T\"]\n+++\nPrint.\n",
        )],
    },
];

#[test]
fn every_right_change_passes() -> TestResult {
    let mut wrong = Vec::new();
    for change in CHANGES {
        for (stage, report) in stages(change)? {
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
    for &(why, broken) in REPAIRS {
        let scratch = folder()?;
        let root = scratch.path();
        put(root, &[("T", "Task", ""), broken])?;
        save(root)?;
        git(root, &["update-ref", "refs/remotes/origin/main", "HEAD"])?;
        put(
            root,
            &[("T", "Task", ""), ("M", "Milestone", "tracks = \"T\"")],
        )?;
        let file = match broken.0 {
            "PLAN" => "PLAN.md".to_owned(),
            key => format!("items/{key}.md"),
        };
        for stage in 0..3 {
            let report = report(root)?;
            if report["complete"] != true
                || report["history"] != "incomplete"
                || !named(&report, &file)
            {
                wrong.push(format!("{why}, {stage} commits later: {report:#}"));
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
