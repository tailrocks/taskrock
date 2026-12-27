use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use crate::config;
use crate::plan::files::read_file;
use crate::plan::graph::Graph;
use crate::plan::model::{Findings, Item, Plan, error};

pub(super) fn check(
    root: &Path,
    plan: Option<&Plan>,
    items: &[Item],
    graph: &Graph<'_>,
    out: &mut Findings,
) {
    let configs = load(root, plan, out);
    let pinned = plan.is_some_and(|plan| !plan.head.configs.is_empty());
    let mut aliases = BTreeMap::new();
    for (index, item) in items.iter().enumerate() {
        let mut scope = BTreeSet::new();
        for repo in graph
            .repo(index)
            .into_iter()
            .chain(item.head.repos.iter().map(String::as_str))
        {
            let Some((owner, name)) = repository(repo) else {
                item.finding(
                    out,
                    "repo",
                    format_args!("expected at least two repository path components: {repo}"),
                );
                continue;
            };
            let folded = identity(repo);
            if !scope.insert(folded.clone()) {
                item.finding(
                    out,
                    "repo",
                    format_args!("{repo} already appears in this item's scope"),
                );
            }
            let first = aliases.entry(folded).or_insert(repo);
            if *first != repo {
                item.finding(
                    out,
                    "repo-case",
                    format_args!("{repo} has ambiguous casing with {first}"),
                );
            }
            if pinned {
                match configs.get(&identity(owner)) {
                    Some(repos) if repos.contains(&identity(name)) => {}
                    Some(_) => item.finding(
                        out,
                        "repo-config",
                        format_args!("{repo} is not named by {owner}'s pinned config"),
                    ),
                    None => item.finding(
                        out,
                        "repo-config",
                        format_args!("{owner} has no usable pinned config"),
                    ),
                }
            }
        }
    }
}

fn load(
    root: &Path,
    plan: Option<&Plan>,
    out: &mut Findings,
) -> BTreeMap<String, BTreeSet<String>> {
    let mut result = BTreeMap::new();
    let mut owners = BTreeSet::new();
    for (owner, file) in plan.into_iter().flat_map(|plan| &plan.head.configs) {
        let folded_owner = identity(owner);
        if !component(owner) || !owners.insert(folded_owner.clone()) {
            error(
                out,
                "PLAN.md",
                1,
                "repo-config",
                format_args!("invalid or ambiguous organization {owner}"),
            );
            continue;
        }
        let Some(text) = read_file(root, file, out) else {
            continue;
        };
        let config = match config::parse::parse(&text) {
            Ok(config) => config,
            Err(problem) => {
                error(out, file, 1, "repo-config", problem);
                continue;
            }
        };
        let problems = config::check::check(&config);
        if !problems.is_empty() {
            for problem in problems {
                error(out, file, 1, "repo-config", problem);
            }
            continue;
        }
        let mut scope = BTreeMap::new();
        for repo in config
            .projects
            .into_iter()
            .flat_map(|project| project.repos)
        {
            let folded = identity(&repo);
            if let Some(prior) = scope.insert(folded, repo.clone())
                && prior != repo
            {
                error(
                    out,
                    file,
                    1,
                    "repo-case",
                    format_args!("{repo} has ambiguous casing with {prior}"),
                );
            }
        }
        result.insert(folded_owner, scope.into_keys().collect());
    }
    result
}

/// Two spellings with one identity name one repository: GitHub ignores letter case.
pub(in crate::plan) fn identity(name: &str) -> String {
    name.to_ascii_lowercase()
}

pub(in crate::plan) fn repository(repo: &str) -> Option<(&str, &str)> {
    let (owner, name) = repo.split_once('/')?;
    repo.split('/').all(component).then_some((owner, name))
}

fn component(text: &str) -> bool {
    text != "."
        && text != ".."
        && !text.is_empty()
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
}
