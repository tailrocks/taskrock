//! Tests for GitHub's paged review ledger.

use serde_json::{Value, json};

use crate::pr::snapshot::case_tests::{Case, ledger_page};
use crate::pr::snapshot::{PullSnapshot, ReviewChangeKind, read};
use crate::pr::status;

fn read_pages(pages: Vec<Result<String, String>>) -> PullSnapshot {
    let mut case = Case::recorded(2963);
    case.ledger = Some(pages);
    read(&case.gh(), &case.link()).expect("the pull is read")
}

fn next_event_page() -> String {
    let mut first = ledger_page(&[], &[], &[]);
    first["data"]["repository"]["pullRequest"]["timelineItems"]["pageInfo"] =
        json!({"hasNextPage": true, "endCursor": "next-event"});
    first.to_string()
}

fn actor(login: &str, kind: &str) -> Value {
    json!({"login": login, "__typename": kind})
}

fn deletion(author: &Value) -> Value {
    json!({"__typename": "CommentDeletedEvent", "actor": actor("reviewer", "User"),
        "deletedCommentAuthor": author})
}

#[test]
fn ledger_reads_deletions_on_later_pages_without_rereading_other_connections() {
    let mut case = Case::recorded(2963);
    let event = deletion(&actor("review-app", "Bot"));
    let second = ledger_page(&[], &[], &[event]);
    case.ledger = Some(vec![Ok(next_event_page()), Ok(second.to_string())]);
    let gh = case.gh();
    let snapshot = read(&gh, &case.link()).expect("the pull is read");
    let changes = &snapshot.review_ledger.changes;
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].kind, ReviewChangeKind::CommentDeleted);
    assert_eq!(changes[0].login, "review-app[bot]");
    assert!(snapshot.problems.is_empty(), "{:?}", snapshot.problems);
    let calls = gh.calls();
    let last = calls
        .iter()
        .filter_map(|(_, input)| input.as_deref())
        .find(|input| input.contains(r#""eventCursor":"next-event""#))
        .expect("the timeline is paged");
    assert!(last.contains(r#""readComments":false"#));
    assert!(last.contains(r#""readReviews":false"#));
}

#[test]
fn ledger_a_failed_later_page_makes_the_review_state_unknown() {
    let mut case = Case::recorded(2963);
    case.ledger = Some(vec![
        Ok(next_event_page()),
        Err("gh: Bad Gateway (HTTP 502)".to_owned()),
    ]);
    let gh = case.gh().fail("taskrock.toml", "gh: Not Found (HTTP 404)");
    let (snapshot, verdict) = status::verdict(&gh, &case.link()).expect("the pull is judged");
    assert!(
        snapshot
            .problems
            .iter()
            .any(|p| p.contains("review ledger"))
    );
    assert!(
        verdict
            .findings
            .iter()
            .any(|f| f.code.as_str() == "unknown_state")
    );
}

#[test]
fn ledger_an_unidentifiable_deletion_is_not_a_complete_ledger() {
    let page = ledger_page(&[], &[], &[deletion(&Value::Null)]);
    let snapshot = read_pages(vec![Ok(page.to_string())]);
    assert!(
        snapshot
            .problems
            .iter()
            .any(|p| p.contains("deletion has no author"))
    );
}

fn review(author: &Value) -> Value {
    json!({"id": "R", "state": "COMMENTED", "author": author, "isMinimized": false,
        "lastEditedAt": null, "editor": null})
}

#[test]
fn ledger_only_a_submitted_bot_review_is_activity_of_a_bot() {
    let bot = review(&actor("review-app", "Bot"));
    let user = review(&actor("review-app", "User"));
    let mut pending = bot.clone();
    pending["state"] = json!("PENDING");
    let page = ledger_page(&[], &[user, pending, bot], &[]);
    let snapshot = read_pages(vec![Ok(page.to_string())]);
    assert_eq!(snapshot.review_ledger.bot_activity, ["review-app[bot]"]);
}

#[test]
fn ledger_reports_a_review_that_someone_else_edited() {
    for (editor, changed) in [
        (actor("review-app", "Bot"), 0),
        (actor("reviewer", "User"), 1),
    ] {
        let mut review = review(&actor("review-app", "Bot"));
        review["lastEditedAt"] = json!("2026-11-28T09:00:00Z");
        review["editor"] = editor;
        let page = ledger_page(&[], &[review], &[]);
        let changes = read_pages(vec![Ok(page.to_string())]).review_ledger.changes;
        assert_eq!(changes.len(), changed);
        assert!(
            changes
                .iter()
                .all(|c| c.kind == ReviewChangeKind::ReviewEdited)
        );
    }
}

#[test]
fn ledger_keeps_the_dismissal_actor_and_reports_minimization() {
    let bot = actor("review-app", "Bot");
    let event = json!({"__typename": "ReviewDismissedEvent",
        "actor": actor("reviewer", "User"), "review": {"id": "R", "author": bot}});
    let mut review = review(&bot);
    review["state"] = json!("DISMISSED");
    review["isMinimized"] = json!(true);
    let page = ledger_page(&[], &[review], &[event]);
    let snapshot = read_pages(vec![Ok(page.to_string())]);
    let changes = &snapshot.review_ledger.changes;
    assert_eq!(changes.len(), 2);
    assert_eq!(changes[0].kind, ReviewChangeKind::ReviewMinimized);
    assert_eq!(changes[1].kind, ReviewChangeKind::ReviewDismissed);
    assert_eq!(
        changes[1].actor.as_ref().expect("an actor").login,
        "reviewer"
    );
}
