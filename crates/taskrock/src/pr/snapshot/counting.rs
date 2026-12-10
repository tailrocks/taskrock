//! Which check runs count for a name. The `checks` of a snapshot, `rules::checks` and
//! `workflow::veto` all ask here, so that they judge the same runs.

use super::{CheckFact, CheckSource, RequiredCheckFact};

/// One entry for each rule that requires `name`: the app that the rule pins, if any, and the run
/// that counts for the rule. That is the newest run (highest id, as in `gh pr checks`) of the name
/// from the pinned app, or from any app when the rule pins none. A run with no app id satisfies no
/// pin. A name that no rule requires has one entry with no pin.
pub(in crate::pr) fn per_rule<'a>(
    all: &'a [CheckSource],
    rules: &[RequiredCheckFact],
    name: &str,
) -> Vec<(Option<u64>, Option<&'a CheckSource>)> {
    let mut pins: Vec<Option<u64>> = rules
        .iter()
        .filter(|rule| rule.context == name)
        .map(|rule| rule.integration_id)
        .collect();
    if pins.is_empty() {
        pins.push(None);
    }
    pins.into_iter()
        .map(|pin| {
            let run = all
                .iter()
                .filter(|run| run.name == name && pin.is_none_or(|app| run.app_id == Some(app)))
                .max_by_key(|run| run.id);
            (pin, run)
        })
        .collect()
}

/// The runs that count for `name`, each once.
pub(in crate::pr) fn runs<'a>(
    all: &'a [CheckSource],
    rules: &[RequiredCheckFact],
    name: &str,
) -> Vec<&'a CheckSource> {
    let mut found: Vec<_> = per_rule(all, rules, name)
        .into_iter()
        .filter_map(|(_, run)| run)
        .collect();
    found.sort_by_key(|run| run.id);
    found.dedup_by_key(|run| run.id);
    found
}

/// One fact for each run that counts. A name keeps the place of its first appearance.
pub(super) fn facts(all: &[CheckSource], rules: &[RequiredCheckFact]) -> Vec<CheckFact> {
    let mut names: Vec<&str> = Vec::new();
    for run in all {
        if !names.contains(&run.name.as_str()) {
            names.push(&run.name);
        }
    }
    names
        .into_iter()
        .flat_map(|name| runs(all, rules, name))
        .map(|run| CheckFact {
            name: run.name.clone(),
            completed: run.completed,
            conclusion: run.conclusion.clone(),
        })
        .collect()
}
