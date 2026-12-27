use serde_json::{Value, json};

use super::History;
use crate::plan::model::{Confidence, Status, WarningRule};

macro_rules! variants {
    ($($variant:path),+ $(,)?) => {
        [$($variant),+].map(|value| {
            let ($($variant)|+) = value;
            value
        })
    };
}

#[test]
fn roadmap_covers_the_reader_wire_values() {
    let expected: Value = serde_json::from_str(include_str!(
        "../../../fixtures/plan-markdown/roadmap-values.json"
    ))
    .expect("roadmap-values.json is JSON");
    assert_eq!(
        json!({
            "status": variants![Status::Planned, Status::InWork, Status::Blocked, Status::Done],
            "history": variants![History::Unavailable, History::Checked, History::Incomplete],
            "confidence": variants![Confidence::OnSchedule, Confidence::AtRisk, Confidence::GoalUnproven],
            "warnings": variants![WarningRule::HistoryRead, WarningRule::TracksStatus].map(WarningRule::as_str),
        }),
        expected
    );
}
