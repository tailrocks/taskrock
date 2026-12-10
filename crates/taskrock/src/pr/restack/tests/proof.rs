//! Both sides of `--onto-from` are proven (`landed::Landed`): every commit restack drops is in a
//! pull request merged into the default branch, and no commit it keeps is in one or already on
//! the default branch. A head already on the default branch is a no-op only after the same proof.
#![cfg(unix)]

use std::fs;

use super::dropped::squash;
use super::hub::Listed;
use super::layouts::{refused_with, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, commit, rev};
use super::real_git::{Repo, git};
use super::wrappers::assert_rows;

const UNPROVEN: &str = "is in no pull request that was merged into main";
const LANDED: &str = "which was merged into main";
const ON_DEFAULT: &str = "is already on main";

/// A fixture and the first commit of its pull request, which plays the stacked parent.
fn stacked() -> (Fixture, String) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let parent = Repo(fx.path()).run(&["rev-parse", "feat/child~1"]);
    let parent = parent.expect("parent").text.trim().to_owned();
    (fx, parent)
}

/// Commit `text` to `file` on the checked-out branch and return the commit.
fn add(fx: &Fixture, file: &str, text: &str) -> String {
    fs::write(fx.path().join(file), text).expect("write");
    commit(&fx.path(), &[file], file);
    rev(&fx.path())
}

fn remove(fx: &Fixture, file: &str) -> String {
    assert!(git(&fx.path(), &["rm", "-q", file]));
    assert!(git(&fx.path(), &["commit", "-qm", "remove"]));
    rev(&fx.path())
}

/// Make the checked-out branch the head of the pull request.
fn publish(fx: &mut Fixture) {
    fx.old = rev(&fx.path());
    let bare = fx.bare().display().to_string();
    let push = ["push", "-q", "-f", &bare, "feat/child:feat/child"];
    assert!(git(&fx.path(), &push));
}

/// Refused naming `parts`, and the origin still holds the head.
fn refused_row(
    row: &str,
    fx: &Fixture,
    onto: &str,
    parts: &[&str],
) -> (String, Result<(), String>) {
    let result = fx.run_onto(&[], onto);
    report(row, &result);
    let outcome = refused_with(&result, parts).and_then(|()| {
        (fx.pushed() == fx.old)
            .then_some(())
            .ok_or_else(|| "the run pushed".to_owned())
    });
    (row.to_owned(), outcome)
}

/// Two commits of the pull request cancel each other, so dropping them leaves the files of the
/// squashed parent: only the proof that they landed refuses it.
#[test]
fn own_commits_that_cancel_each_other_are_never_dropped() {
    let (mut fx, parent) = stacked();
    assert!(git(&fx.path(), &["reset", "-q", "--hard", &parent]));
    add(&fx, "x", "x\n");
    let cancel = remove(&fx, "x");
    add(&fx, "y", "y\n");
    publish(&mut fx);
    squash(&fx, &parent, |_| {});
    fx.land(7, &parent, &[&parent]);
    assert_rows(vec![refused_row("cancel", &fx, &cancel, &[UNPROVEN])]);
}

/// The parent added a secret and removed it again. Replaying from its first commit would push
/// both to the pull request.
#[test]
fn a_parent_commit_before_its_last_never_replays_the_rest() {
    let (mut fx, first) = stacked();
    assert!(git(&fx.path(), &["reset", "-q", "--hard", &first]));
    let secret = add(&fx, "secret", "TOKEN=abc\n");
    let last = remove(&fx, "secret");
    add(&fx, "y", "y\n");
    publish(&mut fx);
    squash(&fx, &last, |_| {});
    fx.land(7, &last, &[&first, &secret, &last]);
    assert_rows(vec![refused_row(
        "first of three",
        &fx,
        &first,
        &[LANDED, "#7"],
    )]);
}

/// The first of two stacked parents is named, and the second landed and was reverted.
#[test]
fn a_grandparent_never_republishes_a_reverted_parent() {
    let (mut fx, grandparent) = stacked();
    squash(&fx, &grandparent, |_| {});
    fx.land(6, &grandparent, &[&grandparent]);
    let parent = fx.old.clone();
    add(&fx, "y", "y\n");
    publish(&mut fx);
    squash(&fx, &parent, |fx| {
        assert!(git(&fx.path(), &["revert", "--no-edit", "HEAD"]));
    });
    fx.land(7, &parent, &[&parent]);
    assert_rows(vec![refused_row(
        "grandparent",
        &fx,
        &grandparent,
        &[LANDED, "#7"],
    )]);
}

/// The fork point is in a merged pull request, so it proves the dropped side. The parent above it
/// landed and was reverted, and replaying from the fork point would bring it back.
#[test]
fn a_fork_point_never_republishes_a_reverted_commit() {
    let (mut squashed, parent) = stacked();
    squash(&squashed, &parent, |fx| {
        assert!(git(&fx.path(), &["revert", "--no-edit", "HEAD"]));
    });
    squashed.land(7, &parent, &[&parent]);
    let by_squash = refused_row("squashed", &squashed, &squashed.base, &[LANDED, "#7"]);
    let (merged, parent) = stacked();
    let path = merged.path();
    assert!(git(&path, &["checkout", "-q", "main"]));
    assert!(git(
        &path,
        &["merge", "-q", "--no-ff", "--no-edit", &parent]
    ));
    assert!(git(&path, &["revert", "--no-edit", "-m", "1", "HEAD"]));
    let bare = merged.bare().display().to_string();
    assert!(git(&path, &["push", "-q", &bare, "main:main"]));
    assert!(git(&path, &["checkout", "-q", "feat/child"]));
    let by_merge = refused_row("merge commit", &merged, &merged.base, &[ON_DEFAULT]);
    assert_rows(vec![by_squash, by_merge]);
}

/// "Update branch" merged the default branch into the pull request, so its head is on the
/// default branch and still holds the parent's commit.
#[test]
fn a_head_that_still_holds_the_parent_is_not_a_no_op() {
    let (mut fx, parent) = stacked();
    squash(&fx, &parent, |_| {});
    fx.land(7, &parent, &[&parent]);
    assert!(git(&fx.path(), &["merge", "-q", "--no-edit", "main"]));
    publish(&mut fx);
    let held = refused_row("real parent", &fx, &parent, &[LANDED, "#7"]);
    let bogus = "f".repeat(40);
    let unknown = refused_row("no such commit", &fx, &bogus, &[UNPROVEN]);
    assert_rows(vec![held, unknown]);
}

/// A listing alone proves nothing: the pull request must be merged into the default branch, and
/// its head must hold the commit.
#[test]
fn onto_from_must_be_held_by_a_merged_pull_request_into_the_default_branch() {
    let row = |name: &str, change: &dyn Fn(&mut Fixture, &str)| {
        let (mut fx, parent) = stacked();
        squash(&fx, &parent, |_| {});
        change(&mut fx, &parent);
        refused_row(name, &fx, &parent, &[UNPROVEN])
    };
    let listed = |merged: bool, base: &'static str| {
        move |fx: &mut Fixture, parent: &str| {
            fx.publish_pull(7, parent);
            fx.listed.push(Listed {
                base,
                merged,
                ..Listed::merged(7, &[parent])
            });
        }
    };
    assert_rows(vec![
        row("no pull request", &|_, _| {}),
        row("still open", &listed(false, "main")),
        row("another base", &listed(true, "feat/parent")),
        row("another repository", &|fx, parent| {
            fx.publish_pull(7, parent);
            fx.listed.push(Listed {
                repository: "someone/r",
                ..Listed::merged(7, &[parent])
            });
        }),
        row("not in its head", &|fx, parent| {
            let fork = fx.base.clone();
            fx.land(7, &fork, &[parent]);
        }),
    ]);
}
