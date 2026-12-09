//! Round 6, decision 6: `--onto-from` is a full lowercase hex object id and an ancestor of the
//! pull request head, and no revision is read as an option. Interrogate 6.
#![cfg(unix)]

use std::fs;

use super::layouts::{refused_with, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, commit, rev};
use super::real_git::git;
use super::wrappers::{assert_rows, check_served, served};

const FORMAT: &str = "--onto-from must be a full lowercase hex object id";
const ANCESTOR: &str = "is not an ancestor of the pull request head";

/// Run with `parent` as `--onto-from`; the row must be refused naming `parts`, nothing pushed.
fn refused_row(
    row: &str,
    parent: impl Fn(&Fixture) -> String,
    parts: &[&str],
) -> (String, Result<(), String>) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let parent = parent(&fx);
    let result = fx.run_onto(&served(&fx), &parent);
    let name = format!("{row} ({parent})");
    report(&name, &result);
    let outcome = refused_with(&result, parts).and_then(|()| {
        (fx.pushed() == fx.old)
            .then_some(())
            .ok_or_else(|| "the run pushed".to_owned())
    });
    (name, outcome)
}

#[test]
fn onto_from_is_never_read_as_an_option() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let written = fx.out.path().join("written");
    let parent = format!("--output={}", written.display());
    let result = fx.run_onto(&served(&fx), &parent);
    report("--output", &result);
    let files: Vec<String> = fs::read_dir(fx.out.path())
        .expect("out")
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with("written"))
        .collect();
    let outcome = refused_with(&result, &[FORMAT]).and_then(|()| {
        files
            .is_empty()
            .then_some(())
            .ok_or_else(|| format!("Git wrote {files:?}"))
    });
    assert_rows(vec![("--output".to_owned(), outcome)]);
}

#[test]
fn onto_from_must_be_a_full_lowercase_hex_id() {
    let rows = vec![
        refused_row("abbreviated", |fx| fx.base[..7].to_owned(), &[FORMAT]),
        refused_row("revision expression", |_| "HEAD~1".to_owned(), &[FORMAT]),
        refused_row(
            "uppercase",
            |fx| fx.base.to_uppercase(),
            &[FORMAT, "lowercase"],
        ),
    ];
    assert_rows(rows);
}

#[test]
fn onto_from_must_be_an_ancestor_of_the_head() {
    let main_tip = |fx: &Fixture| {
        super::real_git::Repo(fx.path())
            .run(&["rev-parse", "main"])
            .expect("main")
            .text
            .trim()
            .to_owned()
    };
    let orphan = |fx: &Fixture| {
        let path = fx.path();
        assert!(git(&path, &["checkout", "-q", "--orphan", "unrelated"]));
        assert!(git(&path, &["rm", "-rfq", "."]));
        fs::write(path.join("u"), "u\n").expect("u");
        commit(&path, &["u"], "unrelated");
        let orphan = rev(&path);
        assert!(git(&path, &["checkout", "-qf", "feat/child"]));
        orphan
    };
    let rows = vec![
        refused_row("default branch tip", main_tip, &[ANCESTOR]),
        refused_row("orphan", orphan, &[ANCESTOR]),
    ];
    assert_rows(rows);
}

#[test]
fn a_full_lowercase_ancestor_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let base = fx.base.clone();
    let result = fx.run_onto(&served(&fx), &base);
    report("lowercase twin", &result);
    assert_rows(vec![(
        "lowercase twin".to_owned(),
        check_served(&fx, &result),
    )]);
}
