use super::collection::{assert_none, collection, plan, put, refused, report, stages};
use super::{TestResult, folder};

#[test]
fn every_wrong_plan_fails_with_its_rule() -> TestResult {
    let mut wrong = Vec::new();
    for case in collection()?.wrong_plans {
        let report = plan(&case.after)?;
        if !refused(&report, &case.rule) {
            wrong.push(format!(
                "{} [{}]: {}",
                case.why, case.rule, report["findings"]
            ));
        }
    }
    assert_none("wrong plans passed", &wrong);
    Ok(())
}

#[test]
fn every_wrong_change_fails_with_its_rule() -> TestResult {
    let mut wrong = Vec::new();
    for change in collection()?.wrong_changes {
        for (stage, report) in stages(&change.before, &change.after)? {
            if !refused(&report, &change.rule) {
                wrong.push(format!(
                    "{}, {stage} [{}]: {}",
                    change.why, change.rule, report["findings"]
                ));
            }
        }
    }
    assert_none("wrong changes passed", &wrong);
    Ok(())
}

#[test]
fn a_second_binding_of_a_repository_is_reported_at_its_own_line() -> TestResult {
    let scratch = folder()?;
    let root = scratch.path();
    for bindings in [
        "[engines.github]\nmilestone = [\n  {number=3, repo=\"ink-coop/press\"},\n  {number=4, repo=\"Ink-Coop/Press\"},\n]",
        "[[engines.github.milestone]]\nnumber = 3\nrepo = \"ink-coop/press\"\n[[engines.github.milestone]]\nnumber = 4\nrepo = \"Ink-Coop/Press\"",
    ] {
        put(root, &[("M", "Milestone", bindings)])?;
        let text = std::fs::read_to_string(root.join("items/M.md"))?;
        let line = text
            .lines()
            .position(|line| line.contains("Ink-Coop/Press"))
            .ok_or("the second binding")?
            + 1;
        let report = report(root)?;
        let findings = report["findings"].as_array().ok_or("findings")?;
        assert_eq!(findings.len(), 1, "{report:#}");
        assert_eq!(findings[0]["rule"], "engine-field");
        assert_eq!(findings[0]["source"]["line"], line);
    }
    Ok(())
}
