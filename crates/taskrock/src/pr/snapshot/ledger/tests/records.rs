//! Records that GitHub cannot tie to an author, long pull requests and edit histories.

use serde_json::{Value, json};

use super::{actor, deletion, read_pages, review};
use crate::pr::snapshot::case_tests::{history, ledger_comment, ledger_page};
use crate::pr::snapshot::{ReviewActor, ReviewChange, ReviewChangeKind};

const CODEX: &str = "chatgpt-codex-connector[bot]";

fn dismissal(review: &Value) -> Value {
    json!({"__typename": "ReviewDismissedEvent", "actor": actor("reviewer", "User"),
        "review": review})
}

#[test]
fn ledger_a_record_that_names_no_author_blocks_nothing() {
    for event in [
        deletion(&Value::Null),
        dismissal(&Value::Null),
        dismissal(&json!({"id": "R", "author": null})),
    ] {
        let page = ledger_page(&[], &[], std::slice::from_ref(&event));
        let snapshot = read_pages(vec![Ok(page.to_string())]);
        assert_eq!(snapshot.problems, [] as [String; 0], "{event}");
        assert_eq!(snapshot.review_ledger.changes, [], "{event}");
    }
}

#[test]
fn ledger_a_dismissal_without_an_author_does_not_excuse_a_dismissed_bot_review() {
    let mut dismissed = review(&actor("review-app", "Bot"));
    dismissed["state"] = json!("DISMISSED");
    let event = dismissal(&json!({"id": "R", "author": null}));
    let page = ledger_page(&[], &[dismissed], &[event]);
    let changes = read_pages(vec![Ok(page.to_string())]).review_ledger.changes;
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].kind, ReviewChangeKind::ReviewDismissed);
}

#[test]
fn ledger_reads_more_than_a_thousand_comments() {
    let pages = (1..=11).map(|n| {
        let mut page = ledger_page(&[], &[], &[]);
        let comments = &mut page["data"]["repository"]["pullRequest"]["comments"];
        comments["pageInfo"] = json!({"hasNextPage": n < 11, "endCursor": format!("c{n}")});
        Ok(page.to_string())
    });
    let snapshot = read_pages(pages.collect());
    assert_eq!(snapshot.problems, [] as [String; 0]);
}

/// A state comment of the connector that its App edited last, with `edits` as its history.
fn edited(edits: Value) -> Value {
    let mut node = ledger_comment(&json!({"body": "x", "user": {"login": CODEX}}));
    node["lastEditedAt"] = json!("2026-11-28T09:00:00Z");
    node["editor"] = actor("chatgpt-codex-connector", "Bot");
    node["userContentEdits"] = edits;
    node
}

fn edit_of(kind: ReviewChangeKind, editor: &str) -> ReviewChange {
    ReviewChange {
        login: CODEX.into(),
        actor: Some(ReviewActor {
            login: editor.into(),
            is_bot: false,
        }),
        kind,
    }
}

#[test]
fn ledger_an_earlier_edit_by_someone_else_is_not_hidden_by_a_later_one_of_the_app() {
    let bot = actor("chatgpt-codex-connector", "Bot");
    let editors = [bot.clone(), actor("someone", "User"), bot.clone()];
    let comment = edited(history(&editors, None));
    let mut submitted = review(&bot);
    submitted["userContentEdits"] = history(&editors, None);
    let page = ledger_page(&[comment], &[submitted], &[]);
    let found = read_pages(vec![Ok(page.to_string())]);
    assert_eq!(
        found.review_ledger.changes,
        [
            edit_of(ReviewChangeKind::CommentEdited, "someone"),
            edit_of(ReviewChangeKind::ReviewEdited, "someone"),
        ]
    );
}

#[test]
fn ledger_reads_the_later_pages_of_an_edit_history() {
    let bot = actor("chatgpt-codex-connector", "Bot");
    let comment = edited(history(std::slice::from_ref(&bot), Some("older")));
    let later = |editor: &Value| {
        let edits = history(std::slice::from_ref(editor), None);
        Ok(json!({"data": {"node": {"userContentEdits": edits}}}).to_string())
    };
    let page = Ok(ledger_page(&[comment], &[], &[]).to_string());
    let clean = read_pages(vec![page.clone(), later(&bot)]);
    assert_eq!(clean.problems, [] as [String; 0]);
    assert_eq!(clean.review_ledger.changes, []);
    let found = read_pages(vec![page.clone(), later(&actor("someone", "User"))]);
    assert_eq!(
        found.review_ledger.changes,
        [edit_of(ReviewChangeKind::CommentEdited, "someone")]
    );
    let failed = read_pages(vec![page, Err("gh: Bad Gateway (HTTP 502)".to_owned())]);
    assert!(failed.problems.iter().any(|p| p.contains("review ledger")));
}
