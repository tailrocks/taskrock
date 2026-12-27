use super::TestResult;
use super::collection::{assert_none, collection, plan, refused, stages};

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
        for (stage, report) in stages(&change)? {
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
