//! `[review.independent]` and the removed `review.codex` in `parse`.

use super::parse;
use crate::config::{IndependentReview, Required};
use crate::error::Error;

#[test]
fn config_independent_defaults_to_waiting_for_a_reviewer_that_was_seen() {
    let config = parse("version = 1\n[review]\nmax_rounds = 2\n").expect("the file parses");
    assert_eq!(config.review.independent, IndependentReview::default());
    assert_eq!(config.review.independent.required, Required::Seen);
    assert_eq!(config.review.independent.trusted_actors, [] as [String; 0]);
    assert_eq!(
        config.review.independent.reviewers[0].login,
        "chatgpt-codex-connector[bot]"
    );
    let table = parse("version = 1\n[review.independent]\nstuck_after_minutes = 10\n")
        .expect("the file parses");
    assert_eq!(table.review.independent.required, Required::Seen);
}

#[test]
fn config_independent_reads_trusted_actors() {
    let text = "version = 1\n[review.independent]\ntrusted_actors = [\"a-maintainer\"]\n";
    let config = parse(text).expect("the file parses");
    assert_eq!(config.review.independent.trusted_actors, ["a-maintainer"]);
}

#[test]
fn config_independent_required_zero_is_read_as_the_explicit_opt_in() {
    let config =
        parse("version = 1\n[review.independent]\nrequired = 0\n").expect("the file parses");
    assert_eq!(config.review.independent.required, Required::Count(0));
}

#[test]
fn config_independent_alone_keeps_the_default_max_rounds() {
    let text = "version = 1\n[review.independent]\nrequired = 1\nrepos = [\"a\"]\n";
    let config = parse(text).expect("parses");
    assert_eq!(config.review.independent.required, Required::Count(1));
    assert_eq!(config.review.independent.repos, ["a"]);
    assert_eq!(
        config.review.independent.reviewers,
        IndependentReview::default().reviewers
    );
    assert_eq!(config.review.max_rounds, 3);
}

#[test]
fn config_independent_reads_reviewers_and_refuses_an_unknown_kind() {
    let reviewer = "[[review.independent.reviewer]]\nlogin = \"x[bot]\"\nkind = \"codex_state\"\n";
    let config = parse(&format!("version = 1\n{reviewer}")).expect("parses");
    let list = &config.review.independent.reviewers;
    assert_eq!(
        (list.len(), list[0].login.as_str(), list[0].request.clone()),
        (1, "x[bot]", None)
    );
    let bad = reviewer.replace("codex_state", "review_verdict");
    assert!(matches!(
        parse(&format!("version = 1\n{bad}")),
        Err(Error::Config(_))
    ));
}

#[test]
fn config_review_codex_is_removed_and_the_error_names_the_replacement() {
    for text in [
        "version = 1\n[review]\ncodex = [\"a\"]\n",
        "version = 1\n[review]\ncodex = []\n",
        "version = 1\n[review]\ncodex = \"a\"\n",
    ] {
        let Err(Error::Config(message)) = parse(text) else {
            panic!("{text} should be refused");
        };
        assert!(message.contains("review.codex was removed"), "{message}");
        assert!(
            message.contains("[review.independent]") && message.contains("required"),
            "{message}"
        );
    }
}
