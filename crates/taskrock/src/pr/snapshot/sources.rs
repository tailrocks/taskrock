//! Apply required-check app identities before checks are judged.

use serde::Deserialize;

use super::{CheckFact, workflows::ActionCheck};

#[derive(Debug, Default)]
pub(super) struct Rules {
    pub required_checks: Vec<Required>,
    pub merge_queue: bool,
    pub readable: bool,
}

#[derive(Debug, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Required {
    pub context: String,
    pub integration_id: Option<u64>,
}

pub(super) struct ScopedCheck {
    pub id: u64,
    pub app_id: Option<u64>,
    pub fact: CheckFact,
}

pub(super) fn names(required: &[Required]) -> Vec<String> {
    let mut names: Vec<_> = required.iter().map(|rule| rule.context.clone()).collect();
    names.sort();
    names.dedup();
    names
}

pub(super) fn actions(actions: &mut Vec<ActionCheck>, required: &[Required]) {
    if required.is_empty() {
        return;
    }
    actions.retain(|check| {
        required.iter().any(|rule| {
            rule.context == check.name
                && (rule.integration_id.is_none() || rule.integration_id == check.app_id)
        })
    });
}

pub(super) fn apply(
    checks: &mut Vec<CheckFact>,
    scoped: &[ScopedCheck],
    required: &[Required],
    statuses: &[CheckFact],
    problems: &mut Vec<String>,
) {
    for name in names(required) {
        let rules: Vec<_> = required
            .iter()
            .filter(|rule| rule.context == name)
            .collect();
        let pins: Vec<_> = rules
            .iter()
            .filter_map(|rule| rule.integration_id)
            .collect();
        if pins.is_empty() {
            continue;
        }
        if scoped
            .iter()
            .any(|check| check.fact.name == name && check.app_id.is_none())
        {
            problems.push(format!(
                "The check {name} has no app ID for its required source."
            ));
        }
        if !rules.iter().any(|rule| rule.integration_id.is_none()) {
            checks.retain(|check| check.name != name);
        }
        let has_pinned_check = scoped.iter().any(|check| {
            check.fact.name == name && check.app_id.is_some_and(|id| pins.contains(&id))
        });
        let multiple_pins = pins.len() > 1;
        for pin in pins {
            let latest = scoped
                .iter()
                .filter(|check| check.fact.name == name && check.app_id == Some(pin))
                .max_by_key(|check| check.id);
            if let Some(check) = latest {
                checks.push(check.fact.clone());
            } else if multiple_pins
                || has_pinned_check
                || !statuses.iter().any(|status| status.name == name)
            {
                checks.push(CheckFact {
                    name: name.clone(),
                    completed: false,
                    conclusion: None,
                });
            }
        }
    }
}

pub(super) fn facts(scoped: &[ScopedCheck]) -> Vec<CheckFact> {
    let mut latest: Vec<&ScopedCheck> = Vec::new();
    for check in scoped {
        match latest
            .iter_mut()
            .find(|seen| seen.fact.name == check.fact.name)
        {
            Some(slot) if slot.id < check.id => *slot = check,
            Some(_) => {}
            None => latest.push(check),
        }
    }
    latest.into_iter().map(|check| check.fact.clone()).collect()
}
