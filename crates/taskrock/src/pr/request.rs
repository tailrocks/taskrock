//! `taskrock pr request-review`: ask each configured reviewer for a review of the head, once.
//!
//! A request is a comment with a hidden line that names the head and the reviewer. The command
//! derives what to do from the comments that exist, so a rerun after a crash or a second run
//! posts nothing for a head and a reviewer that were already asked. After `stuck_after_minutes`
//! without an answer only `--again` asks once more.

use serde_json::json;

use crate::config::{self, Reviewer};
use crate::error::Error;
use crate::gh::Gh;
use crate::github::send;
use crate::link::PullLink;
use crate::pr::snapshot::{self, PullState, request_marker};
use crate::pr::status::evaluate::independent::{HeadReview, head_reviews};
use crate::pr::{EXIT_BLOCKED, EXIT_DONE};

#[cfg(test)]
mod support_tests;
#[cfg(test)]
mod tests;

/// What a run did, one line per reviewer, and its exit code.
struct Outcome {
    lines: Vec<String>,
    code: u8,
}

/// Run `taskrock pr request-review` and return its exit code: 0 when every reviewer that can
/// be asked has been asked or has answered, 20 when one is stuck and `again` was not given.
///
/// # Errors
///
/// Returns the errors of the config load and of the read of the pull request,
/// [`Error::Refused`] for a pull request that is not open, a draft, or not read in full
/// (a request must not be posted twice), and the error of a failed post.
pub fn run(gh: &dyn Gh, link: &PullLink, again: bool) -> Result<u8, Error> {
    let outcome = execute(gh, link, again)?;
    println!("{}", outcome.lines.join("\n"));
    Ok(outcome.code)
}

fn execute(gh: &dyn Gh, link: &PullLink, again: bool) -> Result<Outcome, Error> {
    let config = config::load::load(gh, &link.owner)?;
    let snapshot = snapshot::read(gh, link)?;
    if snapshot.state != PullState::Open {
        return Err(Error::Refused("the pull request is not open".to_owned()));
    }
    if snapshot.draft {
        return Err(Error::Refused(
            "the pull request is a draft, and the bots review it when it is marked ready"
                .to_owned(),
        ));
    }
    if !snapshot.problems.is_empty() {
        return Err(Error::Refused(format!(
            "a request is posted once, so the pull request must be read in full: {}",
            snapshot.problems.join(" ")
        )));
    }
    let head = snapshot.head_sha.get(..7).unwrap_or(&snapshot.head_sha);
    let mut outcome = Outcome {
        lines: Vec::new(),
        code: EXIT_DONE,
    };
    for (reviewer, review) in head_reviews(&snapshot, &config) {
        let login = &reviewer.login;
        let Some(text) = &reviewer.request else {
            outcome.lines.push(format!(
                "{login}: cannot be asked, the config has no request for it"
            ));
            continue;
        };
        let said = match review {
            HeadReview::Satisfied => format!("{login}: has reviewed {head}"),
            HeadReview::Findings => format!("{login}: has reviewed {head} and reports findings"),
            HeadReview::Running { .. } => format!("{login}: is reviewing {head}"),
            HeadReview::Missing {
                requested: Some(_), ..
            } => {
                format!("{login}: was asked for {head} already; --again is for a stuck review")
            }
            HeadReview::Stuck { .. } if !again => {
                outcome.code = EXIT_BLOCKED;
                format!("{login}: is stuck on {head}; run again with --again to ask once more")
            }
            HeadReview::Missing {
                requested: None, ..
            }
            | HeadReview::Stuck { .. } => {
                post(gh, link, reviewer, text, &snapshot.head_sha)?;
                format!("{login}: asked for {head}")
            }
        };
        outcome.lines.push(said);
    }
    Ok(outcome)
}

/// The comment: the request, then the hidden line that names the head and the reviewer.
fn post(
    gh: &dyn Gh,
    link: &PullLink,
    reviewer: &Reviewer,
    text: &str,
    head: &str,
) -> Result<(), Error> {
    let path = format!("{}/issues/{}/comments", link.repo_path(), link.number);
    let body = format!("{text}\n\n{}", request_marker(head, &reviewer.login));
    send(gh, "POST", &path, &json!({ "body": body })).map(|_| ())
}
