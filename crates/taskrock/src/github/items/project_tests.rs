//! Tests of `project_of`: the delivery project of an issue.

use crate::config::ProjectKind;
use crate::error::Error;
use crate::gh::FakeGh;
use crate::github::items::project_of;
use crate::link::{IssueLink, ProjectLink};
use crate::projects::{Marker, marker_line};

use super::MAX_PROJECT_PAGES;

fn issue() -> IssueLink {
    "https://github.com/tailrocks/taskrock/issues/12"
        .parse()
        .expect("link")
}

fn project(number: u64) -> ProjectLink {
    ProjectLink {
        owner: "tailrocks".to_owned(),
        number,
    }
}

fn node(number: u64, kind: Option<ProjectKind>) -> serde_json::Value {
    let readme = kind.map(|kind| {
        let marker = Marker {
            key: format!("k{number}"),
            kind,
        };
        format!("About.\n\n{}", marker_line(&marker))
    });
    serde_json::json!({"project": {"number": number, "readme": readme, "owner": {"login": "tailrocks"}}})
}

fn answer(nodes: &[serde_json::Value]) -> FakeGh {
    let body =
        serde_json::json!({"data": {"repository": {"issue": {"projectItems": {"nodes": nodes}}}}});
    FakeGh::new().ok("graphql", &body.to_string())
}

fn page(cursor: &serde_json::Value) -> String {
    serde_json::json!({"data": {"repository": {"issue": {"projectItems": {
        "pageInfo": {"hasNextPage": true, "endCursor": cursor},
        "nodes": []
    }}}}})
    .to_string()
}

fn message(nodes: &[serde_json::Value]) -> String {
    match project_of(&answer(nodes), &issue()).expect_err("no single project") {
        Error::Project(message) => message,
        other => panic!("not a project error: {other}"),
    }
}

#[test]
fn project_of_returns_project_three() {
    let gh = answer(&[node(3, None)]);
    assert_eq!(project_of(&gh, &issue()).expect("project"), project(3));
}

#[test]
fn project_of_drops_the_portfolio_project() {
    let nodes = [
        node(4, Some(ProjectKind::Portfolio)),
        node(3, Some(ProjectKind::Delivery)),
    ];
    let gh = answer(&nodes);
    assert_eq!(project_of(&gh, &issue()).expect("project"), project(3));
}

#[test]
fn project_with_no_marker_counts_as_delivery() {
    let nodes = [node(4, Some(ProjectKind::Portfolio)), node(3, None)];
    let gh = answer(&nodes);
    assert_eq!(project_of(&gh, &issue()).expect("project"), project(3));
}

#[test]
fn project_of_reads_delivery_projects_after_the_first_page() {
    let portfolios: Vec<_> = (1..=100)
        .map(|number| node(number, Some(ProjectKind::Portfolio)))
        .collect();
    let first = serde_json::json!({"data": {"repository": {"issue": {"projectItems": {
        "pageInfo": {"hasNextPage": true, "endCursor": "cursor-1"},
        "nodes": portfolios
    }}}}});
    let second = serde_json::json!({"data": {"repository": {"issue": {"projectItems": {
        "pageInfo": {"hasNextPage": false, "endCursor": null},
        "nodes": [node(101, None)]
    }}}}});
    let gh = FakeGh::new()
        .ok("graphql", &first.to_string())
        .ok("graphql", &second.to_string());

    assert_eq!(project_of(&gh, &issue()).expect("project"), project(101));
    let calls = gh.calls();
    assert_eq!(calls.len(), 2);
    let next: serde_json::Value =
        serde_json::from_str(calls[1].1.as_deref().expect("input")).expect("json");
    assert_eq!(next["variables"]["after"], "cursor-1");
}

#[test]
fn project_of_returns_a_match_on_the_last_allowed_page() {
    let mut gh = FakeGh::new();
    for page_number in 0..MAX_PROJECT_PAGES {
        let next = page_number + 1 < MAX_PROJECT_PAGES;
        let body = serde_json::json!({"data": {"repository": {"issue": {"projectItems": {
            "pageInfo": {"hasNextPage": next, "endCursor": format!("cursor-{page_number}")},
            "nodes": if next { vec![] } else { vec![node(101, None)] }
        }}}}});
        gh = gh.ok("graphql", &body.to_string());
    }

    assert_eq!(
        project_of(&gh, &issue()).expect("last page project"),
        project(101)
    );
    assert_eq!(gh.calls().len(), MAX_PROJECT_PAGES);
}

#[test]
fn project_of_rejects_delivery_projects_on_different_pages() {
    let first = serde_json::json!({"data": {"repository": {"issue": {"projectItems": {
        "pageInfo": {"hasNextPage": true, "endCursor": "cursor-0"},
        "nodes": [node(101, None)]
    }}}}});
    let second = serde_json::json!({"data": {"repository": {"issue": {"projectItems": {
        "pageInfo": {"hasNextPage": false, "endCursor": "cursor-1"},
        "nodes": [node(102, None)]
    }}}}});
    let gh = FakeGh::new()
        .ok("graphql", &first.to_string())
        .ok("graphql", &second.to_string());

    assert!(matches!(project_of(&gh, &issue()), Err(Error::Project(_))));
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn project_of_rejects_more_pages_than_the_bound() {
    let mut gh = FakeGh::new();
    for page_number in 0..MAX_PROJECT_PAGES {
        gh = gh.ok(
            "graphql",
            &page(&serde_json::json!(format!("cursor-{page_number}"))),
        );
    }

    let error = project_of(&gh, &issue()).expect_err("page limit");
    assert!(matches!(
        error,
        Error::Json(message) if message == "projectItems exceeds 10 pages"
    ));
    assert_eq!(gh.calls().len(), MAX_PROJECT_PAGES);
}

#[test]
fn project_of_rejects_an_empty_next_cursor_without_requesting_another_page() {
    let gh = FakeGh::new().ok("graphql", &page(&serde_json::json!("")));

    assert!(matches!(project_of(&gh, &issue()), Err(Error::Json(_))));
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn project_of_rejects_a_repeated_cursor_without_requesting_another_page() {
    let gh = FakeGh::new()
        .ok("graphql", &page(&serde_json::json!("opaque-cursor")))
        .ok("graphql", &page(&serde_json::json!("opaque-cursor")));

    assert!(matches!(project_of(&gh, &issue()), Err(Error::Json(_))));
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn project_of_rejects_no_delivery_project() {
    let url = issue().url();
    let want = format!("the issue is in no delivery project: {url}");
    assert_eq!(message(&[]), want);
    assert_eq!(message(&[node(4, Some(ProjectKind::Portfolio))]), want);
}

#[test]
fn project_of_rejects_two_delivery_projects() {
    let nodes = [node(3, None), node(5, Some(ProjectKind::Delivery))];
    let want = format!(
        "the issue is in more than one delivery project: {}",
        issue().url()
    );
    assert_eq!(message(&nodes), want);
}

#[test]
fn project_of_sends_the_repository_query_with_a_numeric_number() {
    let gh = answer(&[node(3, None)]);
    project_of(&gh, &issue()).expect("project");
    let calls = gh.calls();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "api graphql --input -");
    let sent: serde_json::Value =
        serde_json::from_str(calls[0].1.as_deref().expect("input")).expect("json");
    let query = sent["query"].as_str().expect("query");
    assert!(query.contains("repository(owner:$o,name:$r){issue(number:$n)"));
    let want = serde_json::json!({"o": "tailrocks", "r": "taskrock", "n": 12, "after": null});
    assert_eq!(sent["variables"], want);
}
