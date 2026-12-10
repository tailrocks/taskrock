//! Read 2: the check runs of the head commit, read twice to prove the list is complete.

use std::collections::HashSet;

use serde::Deserialize;

use super::{PAGE, decode};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::get;
use crate::link::PullLink;
use crate::pr::snapshot::CheckSource;

/// How many pages of check runs one read takes: a ceiling of `MAX_PAGES * PAGE` = 1,000 runs. A
/// head with more is `unknown_state`, the closed-safe outcome; velnor-new reaches about 110.
const MAX_PAGES: usize = 10;

#[derive(Deserialize)]
struct Runs {
    total_count: u64,
    check_runs: Vec<Run>,
}

#[derive(Deserialize)]
struct Run {
    id: u64,
    name: String,
    status: String,
    conclusion: Option<String>,
    app: Option<App>,
    check_suite: Option<Suite>,
}

#[derive(Deserialize)]
struct App {
    slug: Option<String>,
    id: Option<u64>,
}

#[derive(Deserialize)]
struct Suite {
    id: u64,
}

/// The check runs of the head commit. The answer is an object.
pub(in crate::pr::snapshot) fn check_runs(
    gh: &dyn Gh,
    link: &PullLink,
    head: &str,
    problems: &mut Vec<String>,
) -> Result<Vec<CheckSource>, Error> {
    // Offset paging over a set that changes can skip a run and still reach the total, so a count
    // does not prove the read is complete. Stability does: after a read reaches the total, the
    // pages are read a second time, and both reads must give the same total and the same ids.
    let first = read_pass(gh, link, head)?;
    let mut unread = first.unread;
    if unread.is_none() {
        let second = read_pass(gh, link, head)?;
        unread = second.unread.or_else(|| {
            (second.total != first.total || second.ids != first.ids).then(|| {
                format!(
                    "The check runs of the head changed while they were read: {} runs and a total of {} the first time, {} runs and a total of {} the second time.",
                    first.ids.len(),
                    first.total,
                    second.ids.len(),
                    second.total
                )
            })
        });
    }
    problems.extend(unread);
    Ok(first
        .runs
        .into_iter()
        .map(|run| CheckSource {
            id: run.id,
            app_slug: run.app.as_ref().and_then(|app| app.slug.clone()),
            app_id: run.app.as_ref().and_then(|app| app.id),
            suite_id: run.check_suite.map(|suite| suite.id),
            completed: run.status == "completed",
            conclusion: run.conclusion,
            name: run.name,
        })
        .collect())
}

/// One read of the check runs of the head, page by page.
struct Pass {
    runs: Vec<Run>,
    ids: HashSet<u64>,
    total: u64,
    /// The sentence that says why the read is not complete, if it is not.
    unread: Option<String>,
}

/// Follow `page` until the distinct ids reach `total_count`. A run is counted once, by id, so a
/// shifted or ignored `page` cannot pass for a full read. An error on any page fails the read.
fn read_pass(gh: &dyn Gh, link: &PullLink, head: &str) -> Result<Pass, Error> {
    let mut pass = Pass {
        runs: Vec::new(),
        ids: HashSet::new(),
        total: 0,
        unread: None,
    };
    for page in 1..=MAX_PAGES {
        let path = format!(
            "{}/commits/{head}/check-runs?per_page={PAGE}&page={page}",
            link.repo_path()
        );
        let runs: Runs = decode(get(gh, &path)?)?;
        if page == 1 {
            pass.total = runs.total_count;
        } else if pass.total != runs.total_count {
            pass.unread = Some(format!(
                "The check runs of the head changed from {} to {} while they were read, and only {} were read.",
                pass.total,
                runs.total_count,
                pass.ids.len()
            ));
            return Ok(pass);
        }
        let before = pass.ids.len();
        let ids = &mut pass.ids;
        pass.runs
            .extend(runs.check_runs.into_iter().filter(|run| ids.insert(run.id)));
        if pass.ids.len() as u64 >= pass.total {
            return Ok(pass);
        }
        if pass.ids.len() == before {
            pass.unread = Some(format!(
                "The head commit has {} check runs and only {} were read.",
                pass.total,
                pass.ids.len()
            ));
            return Ok(pass);
        }
    }
    pass.unread = Some(format!(
        "The head commit has more than {MAX_PAGES} pages of check runs and only {} were read.",
        pass.ids.len()
    ));
    Ok(pass)
}
