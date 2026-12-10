//! `--onto-from` decides which commits restack drops, so every change up to it must already be in
//! the default branch (`range::check_dropped`). A rerun after the push changes nothing.
#![cfg(unix)]

use std::fs;

use super::layouts::{refused_with, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, commit};
use super::real_git::{Repo, git, rev};
use super::wrappers::{assert_rows, check_served};

const DROPS: &str = "is not in the default branch";

/// A fixture and the first commit of its pull request, which plays the stacked parent.
fn stacked() -> (Fixture, String) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let parent = rev(&Repo(fx.path()), "feat/child~1");
    (fx, parent)
}

/// Squash `parent` into the default branch, let `then` add to it, and publish it.
pub(super) fn squash(fx: &Fixture, parent: &str, then: impl FnOnce(&Fixture)) {
    let path = fx.path();
    assert!(git(&path, &["checkout", "-q", "main"]));
    assert!(git(&path, &["merge", "-q", "--squash", parent]));
    assert!(git(&path, &["commit", "-qm", "squash of the parent"]));
    then(fx);
    let bare = fx.bare().display().to_string();
    assert!(git(&path, &["push", "-q", &bare, "main:main"]));
    assert!(git(&path, &["checkout", "-q", "feat/child"]));
}

/// Restack from `parent`: refused because the drop would lose changes, and nothing pushed.
fn refused_row(row: &str, fx: &Fixture, parent: &str) -> (String, Result<(), String>) {
    let result = fx.run_onto(&[], parent);
    report(row, &result);
    let outcome = refused_with(&result, &[DROPS]).and_then(|()| {
        (fx.pushed() == fx.old)
            .then_some(())
            .ok_or_else(|| "the run pushed".to_owned())
    });
    (row.to_owned(), outcome)
}

/// A pull request merged into the default branch holds the commit, and the default branch still
/// lacks its change: only the merged tree refuses it.
#[test]
fn a_change_the_default_branch_lacks_is_never_dropped() {
    let (mut fx, own) = stacked();
    fx.land(7, &own, &[&own]);
    assert_rows(vec![refused_row("never landed", &fx, &own)]);
}

#[test]
fn a_parent_that_the_default_branch_changed_again_is_refused() {
    let (mut edited, parent) = stacked();
    edited.land(7, &parent, &[&parent]);
    squash(&edited, &parent, |fx| {
        fs::write(fx.path().join("prog"), "#!/bin/sh\nexit 2\n").expect("prog");
        commit(&fx.path(), &["prog"], "change the parent's file");
    });
    let conflict = refused_row("changed again", &edited, &parent);
    let (mut reverted, parent) = stacked();
    reverted.land(7, &parent, &[&parent]);
    squash(&reverted, &parent, |fx| {
        assert!(git(&fx.path(), &["revert", "--no-edit", "HEAD"]));
    });
    let revert = refused_row("reverted", &reverted, &parent);
    assert_rows(vec![conflict, revert]);
}

/// A modify/delete conflict leaves the default branch's version in the merged tree, so the tree
/// alone says nothing is lost: only the conflict itself refuses it.
#[test]
fn a_conflict_refuses_even_when_the_merged_tree_is_the_default_one() {
    let (mut fx, tools) = stacked();
    squash(&fx, &tools, |fx| {
        fs::write(fx.path().join("f"), "main\n").expect("f");
        commit(&fx.path(), &["f"], "change a file the pull request deletes");
    });
    let path = fx.path();
    assert!(git(&path, &["rm", "-q", "f"]));
    assert!(git(&path, &["commit", "-qm", "delete f"]));
    let deletion = rev(&Repo(path.clone()), "HEAD");
    fx.land(7, &deletion, &[&tools, &deletion]);
    fs::write(path.join("g"), "g\n").expect("g");
    commit(&path, &["g"], "more");
    fx.old = rev(&Repo(path.clone()), "HEAD");
    let bare = fx.bare().display().to_string();
    assert!(git(&path, &["push", "-q", &bare, "feat/child:feat/child"]));
    let merged = Repo(path).run(&["merge-tree", "--write-tree", "main", &deletion]);
    let main = rev(&Repo(fx.path()), "main^{tree}");
    let merged = merged.expect("merge-tree");
    assert!(
        !merged.success && merged.text.lines().next() == Some(main.as_str()),
        "control: not a conflict with the default tree: {merged:?}"
    );
    assert_rows(vec![refused_row("modify/delete", &fx, &deletion)]);
}

#[test]
fn a_squashed_parent_is_dropped_and_a_rerun_changes_nothing() {
    let (mut fx, parent) = stacked();
    squash(&fx, &parent, |_| {});
    fx.land(7, &parent, &[&parent]);
    let first = fx.run_onto(&[], &parent);
    report("squashed parent", &first);
    assert_rows(vec![(
        "squashed parent".to_owned(),
        check_served(&fx, &first),
    )]);
    let pushed = fx.pushed();
    let replayed = Repo(fx.bare()).run(&["rev-list", "--count", "main..feat/child"]);
    assert_eq!(replayed.expect("count").text.trim(), "1");
    fx.old.clone_from(&pushed);
    let second = fx.run_onto(&[], &parent);
    report("rerun", &second);
    assert!(matches!(second, Ok(0)), "{second:?}");
    assert_eq!(fx.pushed(), pushed, "the rerun pushed");
}
