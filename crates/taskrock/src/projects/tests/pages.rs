//! Pagination tests for organization project listing.

use super::super::list;
use crate::error::Error;
use crate::gh::FakeGh;

fn page(has_next: bool, cursor: &str) -> String {
    serde_json::json!({"data":{"organization":{"projectsV2":{
        "pageInfo":{"hasNextPage":has_next,"endCursor":cursor},"nodes":[]
    }}}})
    .to_string()
}

#[test]
fn list_sends_the_organization_query_with_the_owner() {
    let gh = FakeGh::new().ok(
        "graphql",
        include_str!("../../../fixtures/projects-page-empty.json"),
    );
    list(&gh, "tailrocks").expect("list");
    let sent = super::sent(&gh);
    let query = sent["query"].as_str().expect("query");
    assert!(query.contains("organization(login:$o){projectsV2(first:100,after:$cursor)"));
    assert_eq!(sent["variables"], serde_json::json!({"o": "tailrocks"}));
}

#[test]
fn list_follows_project_pages_and_skips_closed_projects() {
    let gh = FakeGh::new()
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-first.json"),
        )
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-last.json"),
        );
    let projects = list(&gh, "tailrocks").expect("list");
    let numbers: Vec<_> = projects.iter().map(|item| item.number).collect();
    assert_eq!(numbers, [1, 101]);
    let calls = gh.calls();
    assert_eq!(calls.len(), 2);
    let body: serde_json::Value =
        serde_json::from_str(calls[1].1.as_deref().expect("input")).expect("GraphQL input");
    assert_eq!(body["variables"]["cursor"], "next");
}

#[test]
fn list_rejects_an_empty_end_cursor() {
    let gh = FakeGh::new().ok(
        "graphql",
        include_str!("../../../fixtures/projects-page-empty-cursor.json"),
    );
    assert!(matches!(list(&gh, "tailrocks"), Err(Error::Json(key)) if key == "endCursor"));
}

#[test]
fn list_rejects_a_repeated_end_cursor() {
    let gh = FakeGh::new()
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-first.json"),
        )
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-repeated-cursor.json"),
        );
    assert!(matches!(list(&gh, "tailrocks"), Err(Error::Json(key)) if key == "endCursor"));
}

#[test]
fn list_rejects_a_non_adjacent_repeated_cursor_after_three_requests() {
    let gh = FakeGh::new()
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-cursor-a.json"),
        )
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-cursor-b.json"),
        )
        .ok(
            "graphql",
            include_str!("../../../fixtures/projects-page-cursor-a.json"),
        );
    assert!(matches!(list(&gh, "tailrocks"), Err(Error::Json(key)) if key == "endCursor"));
    assert_eq!(gh.calls().len(), 3);
}

#[test]
fn list_requires_page_info_even_when_nodes_are_present() {
    let gh = FakeGh::new().ok(
        "graphql",
        include_str!("../../../fixtures/projects-page-missing-info.json"),
    );
    assert!(matches!(list(&gh, "tailrocks"), Err(Error::Json(key)) if key == "pageInfo"));
}

#[test]
fn list_requires_has_next_page_to_be_boolean() {
    let gh = FakeGh::new().ok(
        "graphql",
        include_str!("../../../fixtures/projects-page-bad-has-next.json"),
    );
    assert!(matches!(list(&gh, "tailrocks"), Err(Error::Json(key)) if key == "hasNextPage"));
}

#[test]
fn list_accepts_exactly_max_pages_when_the_last_page_is_terminal() {
    let mut gh = FakeGh::new();
    for page_number in 1..=super::super::MAX_PAGES {
        gh = gh.ok(
            "graphql",
            &page(
                page_number < super::super::MAX_PAGES,
                &format!("cursor-{page_number}"),
            ),
        );
    }
    assert_eq!(list(&gh, "tailrocks").expect("list"), Vec::new());
    assert_eq!(gh.calls().len(), super::super::MAX_PAGES);
}

#[test]
fn list_rejects_a_catalog_that_exceeds_max_pages_without_an_extra_request() {
    let mut gh = FakeGh::new();
    for page_number in 1..=super::super::MAX_PAGES {
        gh = gh.ok("graphql", &page(true, &format!("cursor-{page_number}")));
    }
    assert!(matches!(
        list(&gh, "tailrocks"),
        Err(Error::Json(message)) if message.contains(&super::super::MAX_PAGES.to_string())
    ));
    assert_eq!(gh.calls().len(), super::super::MAX_PAGES);
}
