//! The rules of `[review.independent]`.

use super::Names;
use crate::config::{Config, Required};

/// Every broken rule of the independent review, as messages.
pub(super) fn check(config: &Config, out: &mut Vec<String>) {
    let independent = &config.review.independent;
    if independent.stuck_after_minutes < 1 {
        out.push("review.independent.stuck_after_minutes must be at least 1".to_owned());
    }
    let reviewers = independent.reviewers.len();
    match independent.required {
        Required::Count(n) if n as usize > reviewers => out.push(format!(
            "review.independent.required is {n} but only {reviewers} reviewer(s) are configured"
        )),
        Required::Seen if !independent.repos.is_empty() => out.push(
            "review.independent.repos has no effect without review.independent.required".to_owned(),
        ),
        Required::Seen | Required::Count(_) => {}
    }
    if !independent.trusted_actors.is_empty() {
        out.push("review.independent.trusted_actors must be empty until the shared agent identity can be verified".to_owned());
    }
    for login in &independent.trusted_actors {
        if login.to_ascii_lowercase().ends_with("[bot]") {
            out.push(format!(
                "review.independent.trusted_actors cannot include the bot login {login:?}"
            ));
        }
    }
    let keys: Vec<String> = (independent.repos.iter())
        .map(|repo| repo.to_ascii_lowercase())
        .collect();
    let mut names = Names::new("review.independent repository");
    for (repo, key) in independent.repos.iter().zip(&keys) {
        out.extend(names.see(key));
        if repo.is_empty() || repo.contains('/') {
            out.push(format!(
                "review.independent repository {repo:?} must be a repository name of the owner, with no /"
            ));
        }
    }
    let logins: Vec<String> = (independent.reviewers.iter())
        .map(|reviewer| reviewer.login.to_ascii_lowercase())
        .collect();
    let mut names = Names::new("review.independent reviewer");
    for (reviewer, key) in independent.reviewers.iter().zip(&logins) {
        out.extend(names.see(key));
        // GitHub sets the author of a comment, and only an App can hold a `[bot]` login.
        // Any other login could be a user account that a builder controls.
        if !reviewer.login.to_ascii_lowercase().ends_with("[bot]") {
            out.push(format!(
                "review.independent reviewer {:?} must be a GitHub App login ending in [bot]: only such a login cannot be held by a user account",
                reviewer.login
            ));
        }
        if reviewer
            .request
            .as_deref()
            .is_some_and(|r| r.trim().is_empty())
        {
            out.push(format!(
                "review.independent reviewer {} has an empty request; leave it out when the reviewer cannot be asked",
                reviewer.login
            ));
        }
    }
}
