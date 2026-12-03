use super::check;
use crate::config::parse::parse;
use crate::config::{Config, Required, Reviewer, ReviewerKind};

const GOOD: &str = include_str!("../../../fixtures/config-good.toml");

fn with(change: impl FnOnce(&mut Config)) -> Vec<String> {
    let mut config = parse(GOOD).expect("the good fixture parses");
    change(&mut config);
    check(&config)
}

fn with_repos(names: &[&str]) -> Vec<String> {
    with(|c| c.review.independent.repos = names.iter().map(|n| (*n).to_owned()).collect())
}

fn reviewer(login: &str, request: Option<&str>) -> Reviewer {
    Reviewer {
        login: login.to_owned(),
        kind: ReviewerKind::CodexState,
        request: request.map(str::to_owned),
    }
}

#[test]
fn config_independent_accepts_bare_repository_names() {
    assert_eq!(
        with_repos(&["velnor-new", "taskrock"]),
        Vec::<String>::new()
    );
    assert_eq!(with_repos(&[]), Vec::<String>::new());
}

#[test]
fn config_independent_refuses_an_empty_name_and_a_slash() {
    let message = |name: &str| {
        format!(
            "review.independent repository {name} must be a repository name of the owner, with no /"
        )
    };
    assert_eq!(
        with_repos(&["a", "", "o/b"]),
        [message("\"\""), message("\"o/b\"")]
    );
}

#[test]
fn config_independent_lists_a_repository_once_ignoring_case() {
    assert_eq!(
        with_repos(&["Velnor-new", "velnor-new"]),
        ["review.independent repository velnor-new is listed twice"]
    );
}

#[test]
fn config_independent_required_cannot_exceed_the_reviewers() {
    let problems = with(|c| c.review.independent.required = Required::Count(2));
    assert_eq!(
        problems,
        ["review.independent.required is 2 but only 1 reviewer(s) are configured"]
    );
    assert_eq!(
        with(|c| c.review.independent.required = Required::Count(1)),
        Vec::<String>::new()
    );
}

#[test]
fn config_independent_repos_need_an_explicit_required() {
    let seen = |c: &mut Config| {
        c.review.independent.required = Required::Seen;
        c.review.independent.repos = vec!["velnor-new".to_owned()];
    };
    assert_eq!(
        with(seen),
        ["review.independent.repos has no effect without review.independent.required"]
    );
    let zero = |c: &mut Config| {
        seen(c);
        c.review.independent.required = Required::Count(0);
    };
    assert_eq!(with(zero), Vec::<String>::new());
}

#[test]
fn config_independent_reviewer_must_be_an_app_login() {
    let problems = with(|c| c.review.independent.reviewers = vec![reviewer("a-user", None)]);
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert!(problems[0].contains("must be a GitHub App login ending in [bot]"));
}

#[test]
fn config_independent_refuses_bot_logins_in_trusted_actors() {
    let problems = with(|c| {
        c.review.independent.trusted_actors =
            vec!["a-maintainer".to_owned(), "an-app[BOT]".to_owned()];
    });
    assert_eq!(
        problems,
        [
            "review.independent.trusted_actors must be empty until the shared agent identity can be verified",
            "review.independent.trusted_actors cannot include the bot login \"an-app[BOT]\""
        ]
    );
}

#[test]
fn config_independent_refuses_unverified_cleanup_exceptions() {
    let problems = with(|c| c.review.independent.trusted_actors = vec!["maintainer".into()]);
    assert_eq!(
        problems,
        [
            "review.independent.trusted_actors must be empty until the shared agent identity can be verified"
        ]
    );
}

#[test]
fn config_independent_lists_a_reviewer_once_ignoring_case() {
    let problems = with(|c| {
        c.review.independent.reviewers = vec![reviewer("a[bot]", None), reviewer("A[BOT]", None)];
    });
    assert_eq!(
        problems,
        ["review.independent reviewer a[bot] is listed twice"]
    );
}

#[test]
fn config_independent_refuses_an_empty_request_and_a_zero_stuck_time() {
    let problems = with(|c| {
        c.review.independent.reviewers = vec![reviewer("a[bot]", Some("  "))];
        c.review.independent.stuck_after_minutes = 0;
    });
    assert_eq!(problems.len(), 2, "{problems:?}");
    assert!(problems[0].contains("stuck_after_minutes must be at least 1"));
    assert!(problems[1].contains("has an empty request"));
}
