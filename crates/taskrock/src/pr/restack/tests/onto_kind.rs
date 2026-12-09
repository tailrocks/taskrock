//! Round 7, interrogate 6 finding 8: `--onto-from` names a commit object, never a tag, tree or
//! blob that a later command would peel.
#![cfg(unix)]

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::ignored_settings::check;
use super::layouts::{refused_with, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::real_git::{Repo, git};
use super::wrappers::assert_rows;

fn object(fx: &Fixture, spec: &str) -> String {
    Repo(fx.path())
        .run(&["rev-parse", spec])
        .expect("rev-parse")
        .text
        .trim()
        .to_owned()
}

fn refused_kind(fx: &Fixture, row: &str, id: &str, kind: &str) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        parent: Some(id.to_owned()),
        ..Run::default()
    }
    .go(fx);
    let name = format!("{row} ({id})");
    report(&name, &result);
    let text = format!("--onto-from {id} names a {kind}, not a commit");
    let outcome = refused_with(&result, &[&text]).and_then(|()| {
        (fx.pushed() == fx.old)
            .then_some(())
            .ok_or_else(|| "the run pushed".to_owned())
    });
    (name, outcome)
}

/// O1 and its twin in one fixture: the tag id is refused, the commit it tags is served.
#[test]
fn o1_an_annotated_tag_is_refused_and_its_commit_is_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    assert!(git(
        &fx.path(),
        &["tag", "-a", "-m", "t", "tagged", &fx.base]
    ));
    let tag = object(&fx, "refs/tags/tagged");
    let refused = refused_kind(&fx, "O1 annotated tag", &tag, "tag");
    fx.reset_origin();
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("O-T the tagged commit", &result);
    assert_rows(vec![
        refused,
        ("O-T".to_owned(), check(&fx, &server, &result, None)),
    ]);
}

#[test]
fn o2_o3_a_tree_or_blob_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let tree = object(&fx, &format!("{}^{{tree}}", fx.base));
    let blob = object(&fx, &format!("{}:f", fx.base));
    assert_rows(vec![
        refused_kind(&fx, "O2 tree", &tree, "tree"),
        refused_kind(&fx, "O3 blob", &blob, "blob"),
    ]);
}
