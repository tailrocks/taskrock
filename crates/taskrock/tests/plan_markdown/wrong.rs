use super::TestResult;
use super::collection::{Change, Entry, assert_none, plan, refused, stages};

const PLANS: &[(&str, &str, &[Entry])] = &[
    (
        "a prerequisite below a GitHub table would vanish",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.github]\nissue = {number=1}\nblocked_by = [\"NOPE\"]",
        )],
    ),
    (
        "a scope below a GitHub table would vanish",
        "engine-field",
        &[("T", "Task", "[engines.github]\nrepo = \"ink-coop/press\"")],
    ),
    (
        "a prerequisite below an unknown engine would vanish",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.jira]\nsprint = 4\nblocked_by = [\"NOPE\"]",
        )],
    ),
    (
        "a milestone key below an unknown engine would vanish",
        "engine-field",
        &[("T", "Task", "[engines.jira]\nsprint = 4\nmilestone = \"M\"")],
    ),
    (
        "owners below an unknown engine would vanish",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.jira]\nsprint = 4\nowners = [\"person:editor\"]",
        )],
    ),
    (
        "routing below an unknown engine would vanish",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.jira]\nsprint = 4\nreview_agent = \"proofreader\"",
        )],
    ),
    (
        "a hold directly below engines would vanish",
        "engine-field",
        &[("T", "Task", "[engines]\nhold = \"Wait for paper\"")],
    ),
    (
        "a hold below an observation would vanish",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.github.observed]\nhead = \"abc1234\"\nhold = \"Wait for paper\"",
        )],
    ),
    (
        "a hold below a base would vanish",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.gitlab.base]\ntitle = \"Print\"\nhold = \"Wait for paper\"",
        )],
    ),
    (
        "a misspelt GitHub key",
        "engine-field",
        &[("T", "Task", "[engines.github]\nisue = {number=1}")],
    ),
    (
        "a misspelt field in a GitHub base",
        "engine-field",
        &[(
            "T",
            "Task",
            "[engines.github.base]\ndeadlien = \"2027-02-20\"",
        )],
    ),
    (
        "GitHub observations need a table",
        "engine-field",
        &[("T", "Task", "[engines.github]\nobserved = \"open\"")],
    ),
    (
        "each milestone in a list needs its repository",
        "engine-field",
        &[(
            "M",
            "Milestone",
            "[engines.github]\nmilestone = [{number=3}, {number=4}]",
        )],
    ),
    (
        "one milestone of a list has no repository",
        "engine-field",
        &[(
            "M",
            "Milestone",
            "[engines.github]\nmilestone = [{number=3, repo=\"ink-coop/press\"}, {number=4}]",
        )],
    ),
    (
        "blocked needs a reason",
        "blocked-status",
        &[("T", "Task", "status = \"blocked\"")],
    ),
    (
        "a member cannot wait for its own milestone",
        "milestone-blocker",
        &[
            ("M", "Milestone", ""),
            ("T", "Task", "milestone = \"M\"\nblocked_by = [\"M\"]"),
        ],
    ),
    (
        "a prerequisite cycle",
        "dependency-cycle",
        &[
            ("T", "Task", "blocked_by = [\"U\"]"),
            ("U", "Task", "blocked_by = [\"T\"]"),
        ],
    ),
    (
        "a missing prerequisite",
        "missing-blocker",
        &[("T", "Task", "blocked_by = [\"NOPE\"]")],
    ),
    (
        "done without proof",
        "seen",
        &[("T", "Task", "status = \"done\"")],
    ),
    (
        "an observation in the future",
        "seen",
        &[(
            "T",
            "Task",
            "status = \"done\"\nseen = {by=\"person:editor\", at=\"2099-01-01T00:00:00Z\", proof=\"Passed\"}",
        )],
    ),
    (
        "a date without an offset",
        "front-matter",
        &[("T", "Task", "deadline = \"2027-02-20T16:00:00\"")],
    ),
    (
        "a repository without an owner",
        "repo",
        &[("T", "Task", "repo = \"press\"")],
    ),
    (
        "a tracked milestone with its own date",
        "tracks-override",
        &[
            ("M", "Milestone", "tracks = \"T\"\ndeadline = \"@feb\""),
            ("T", "Task", "deadline = \"@feb\""),
        ],
    ),
    (
        "a task without a status",
        "front-matter",
        &[(
            "T",
            "Raw",
            "+++\nkey = \"T\"\ntype = \"Task\"\ntitle = \"Print\"\nconfidence = \"at-risk\"\nparent = \"P\"\n+++\n## Done when\n- [ ] `make proof` prints 16.\n",
        )],
    ),
    (
        "a refresh time without an offset",
        "front-matter",
        &[(
            "PLAN",
            "Raw",
            "+++\nversion = 1\nid = \"paper-fair\"\nzone = \"Asia/Bangkok\"\nlast_success = \"yesterday\"\n+++\nPrint.\n",
        )],
    ),
];

const CHANGES: &[(&str, Change)] = &[
    (
        "history-move",
        Change {
            why: "a date moves without a record",
            before: &[("T", "Task", "deadline = \"@feb\"")],
            after: &[("T", "Task", "deadline = \"@mar\"")],
        },
    ),
    (
        "history-move",
        Change {
            why: "a recorded move disappears",
            before: &[("T", "Task", "deadline = \"@feb\"\nmoves = [<jan to feb>]")],
            after: &[("T", "Task", "deadline = \"@feb\"")],
        },
    ),
    (
        "history-move",
        Change {
            why: "tracking moves the date without a record",
            before: &[
                ("M", "Milestone", "deadline = \"@feb\""),
                ("T", "Task", "deadline = \"@mar\""),
            ],
            after: &[
                ("M", "Milestone", "tracks = \"T\""),
                ("T", "Task", "deadline = \"@mar\""),
            ],
        },
    ),
    (
        "history-move",
        Change {
            why: "the new task's moves do not start at the old date",
            before: &[
                ("M", "Milestone", "tracks = \"T\""),
                ("T", "Task", "deadline = \"@feb\""),
                ("U", "Task", "deadline = \"@apr\"\nmoves = [<mar to apr>]"),
            ],
            after: &[
                ("M", "Milestone", "tracks = \"U\""),
                ("T", "Task", "deadline = \"@feb\""),
                ("U", "Task", "deadline = \"@apr\"\nmoves = [<mar to apr>]"),
            ],
        },
    ),
    (
        "history-move",
        Change {
            why: "the end of tracking moves the date without a record",
            before: &[
                ("M", "Milestone", "tracks = \"T\""),
                ("T", "Task", "deadline = \"@feb\""),
            ],
            after: &[
                ("M", "Milestone", "deadline = \"@mar\""),
                ("T", "Task", "deadline = \"@feb\""),
            ],
        },
    ),
    (
        "history-move",
        Change {
            why: "a readable date is still compared beside a broken file",
            before: &[
                ("T", "Task", "deadline = \"@feb\""),
                ("note", "Raw", "Paper is late.\n"),
            ],
            after: &[("T", "Task", "deadline = \"@mar\"")],
        },
    ),
    (
        "history-retired",
        Change {
            why: "an item disappears",
            before: &[("T", "Task", "")],
            after: &[],
        },
    ),
    (
        "history-type",
        Change {
            why: "a key changes its type",
            before: &[("T", "Task", "")],
            after: &[("T", "Epic", "")],
        },
    ),
];

#[test]
fn every_wrong_plan_fails_with_its_rule() -> TestResult {
    let mut wrong = Vec::new();
    for (why, rule, entries) in PLANS {
        let report = plan(entries)?;
        if !refused(&report, rule) {
            wrong.push(format!("{why} [{rule}]: {}", report["findings"]));
        }
    }
    assert_none("wrong plans passed", &wrong);
    Ok(())
}

#[test]
fn every_wrong_change_fails_with_its_rule() -> TestResult {
    let mut wrong = Vec::new();
    for (rule, change) in CHANGES {
        for (stage, report) in stages(change)? {
            if !refused(&report, rule) {
                wrong.push(format!(
                    "{}, {stage} [{rule}]: {}",
                    change.why, report["findings"]
                ));
            }
        }
    }
    assert_none("wrong changes passed", &wrong);
    Ok(())
}
