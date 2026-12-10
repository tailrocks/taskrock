//! Tests of views that exist: filter, columns, layout, extra views, errors.

use serde_json::json;

use super::{answer, complete_views, existing, fake, input, run_step, view};
use crate::config::ProjectKind::Portfolio;
use crate::error::Error;

const TABLE: &str = "TABLE_LAYOUT";
const FILTER: &str = "type:Initiative";
const ROADMAP: [&str; 3] = ["Title", "Status", "Sub-issues progress"];

#[test]
fn a_filter_that_differs_is_fixed() {
    let initiatives = [
        "Title",
        "Status",
        "Sub-issues progress",
        "Start date",
        "Target date",
    ];
    let views = [
        view("Initiatives", TABLE, "type:Epic", &initiatives),
        view("Roadmap", "ROADMAP_LAYOUT", FILTER, &ROADMAP),
    ];
    let gh = fake(&answer(None, &views), 1);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(
        lines,
        ["update view Initiatives (filter)", "exists view Roadmap"]
    );
    assert_eq!(
        input(&gh, 1),
        json!({"viewId": "V_Initiatives", "filter": FILTER})
    );
}

#[test]
fn a_missing_column_is_added_after_the_visible_ones() {
    let shown = [
        "Title",
        "Assignees",
        "Status",
        "Sub-issues progress",
        "Start date",
    ];
    let views = [
        view("Initiatives", TABLE, FILTER, &shown),
        view("Roadmap", "ROADMAP_LAYOUT", FILTER, &ROADMAP),
    ];
    let gh = fake(&answer(None, &views), 1);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(lines[0], "update view Initiatives (columns)");
    let wanted = [&shown[..], &["Target date"]].concat();
    assert_eq!(
        input(&gh, 1),
        json!({"viewId": "V_Initiatives", "configuration": {"visibleFieldIds": wanted}})
    );
}

#[test]
fn a_required_column_after_the_thirtieth_visible_field_is_recognised() {
    let extras: Vec<String> = (0..36).map(|index| format!("Extra {index}")).collect();
    let mut shown = vec!["Title", "Status", "Sub-issues progress"];
    shown.extend(extras[..31].iter().map(String::as_str));
    shown.push("Start date");
    shown.push("Target date");
    shown.extend(extras[31..35].iter().map(String::as_str));
    let views = [
        view("Initiatives", TABLE, FILTER, &shown),
        view("Roadmap", "ROADMAP_LAYOUT", FILTER, &ROADMAP),
    ];
    let gh = fake(&answer(None, &views), 0);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(lines[0], "exists view Initiatives");
    assert_eq!(gh.calls().len(), 1);
    let query = gh.calls()[0].1.clone().expect("query input");
    assert!(
        !query.contains("first:30"),
        "view fields must not be capped at 30"
    );
    assert!(query.contains("pageInfo{hasNextPage}"));
}

#[test]
fn adding_a_column_preserves_all_forty_visible_fields() {
    let extras: Vec<String> = (0..36).map(|index| format!("Extra {index}")).collect();
    let mut shown = vec!["Title", "Status", "Sub-issues progress", "Start date"];
    shown.extend(extras.iter().map(String::as_str));
    let views = [
        view("Initiatives", TABLE, FILTER, &shown),
        view("Roadmap", "ROADMAP_LAYOUT", FILTER, &ROADMAP),
    ];
    let gh = fake(&answer(None, &views), 1);
    let (result, _) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    let mut expected: Vec<&str> = shown.clone();
    expected.push("Target date");
    assert_eq!(
        input(&gh, 1)["configuration"]["visibleFieldIds"],
        json!(expected)
    );
    let query = gh.calls()[0].1.clone().expect("query input");
    assert!(
        !query.contains("first:30"),
        "view fields must not be capped at 30"
    );
    assert!(query.contains("pageInfo{hasNextPage}"));
}

#[test]
fn a_truncated_visible_field_list_is_refused_without_a_mutation() {
    let mut views = complete_views(Portfolio);
    views[0]["fields"]["pageInfo"]["hasNextPage"] = json!(true);
    let gh = fake(&answer(None, &views), 0);
    let error = run_step(&gh, &existing(Portfolio), false)
        .0
        .expect_err("truncated");
    assert_eq!(
        error.to_string(),
        "view Initiatives: visible fields are truncated"
    );
    assert_eq!(gh.calls().len(), 1);
    assert!(
        gh.calls()[0]
            .1
            .as_deref()
            .expect("query input")
            .contains("pageInfo{hasNextPage}")
    );
}

#[test]
fn a_malformed_page_info_is_refused_without_a_mutation() {
    let mut views = complete_views(Portfolio);
    views[0]["fields"]["pageInfo"]["hasNextPage"] = json!("yes");
    let gh = fake(&answer(None, &views), 0);
    let (result, _) = run_step(&gh, &existing(Portfolio), false);
    assert!(matches!(result, Err(Error::Json(_))));
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn a_layout_that_differs_is_fixed() {
    let mut views = complete_views(Portfolio);
    views[1] = view("Roadmap", TABLE, FILTER, &ROADMAP);
    let gh = fake(&answer(None, &views), 1);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(lines[1], "update view Roadmap (layout)");
    assert_eq!(
        input(&gh, 1),
        json!({"viewId": "V_Roadmap", "layout": "ROADMAP_LAYOUT"})
    );
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn a_layout_filter_and_columns_that_differ_are_fixed_by_one_update() {
    let mut views = complete_views(Portfolio);
    views[1] = view("Roadmap", TABLE, "type:Epic", &["Title"]);
    let gh = fake(&answer(None, &views), 1);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(lines[1], "update view Roadmap (layout, filter, columns)");
    assert_eq!(
        input(&gh, 1),
        json!({
            "viewId": "V_Roadmap",
            "layout": "ROADMAP_LAYOUT",
            "filter": FILTER,
            "configuration": {"visibleFieldIds": ["Title", "Status", "Sub-issues progress"]},
        })
    );
    assert_eq!(gh.calls().len(), 2);
}

#[test]
fn views_with_the_wanted_layout_print_only_exists_and_write_nothing() {
    let gh = fake(&answer(None, &complete_views(Portfolio)), 0);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(lines, ["exists view Initiatives", "exists view Roadmap"]);
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn a_layout_that_differs_changes_nothing_in_a_dry_run() {
    let mut views = complete_views(Portfolio);
    views[1] = view("Roadmap", TABLE, FILTER, &ROADMAP);
    let gh = fake(&answer(None, &views), 0);
    let (result, lines) = run_step(&gh, &existing(Portfolio), true);
    result.expect("step");
    assert_eq!(lines[1], "update view Roadmap (layout)");
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn an_extra_view_is_noted_and_kept() {
    let mut views = complete_views(Portfolio);
    views.push(view("Old", TABLE, "", &[]));
    let gh = fake(&answer(None, &views), 0);
    let (result, lines) = run_step(&gh, &existing(Portfolio), false);
    result.expect("step");
    assert_eq!(lines.last().expect("line"), "extra view Old");
    assert_eq!(lines.len(), 3);
    assert_eq!(gh.calls().len(), 1);
}

#[test]
fn a_column_that_is_not_a_field_is_an_error() {
    let fields = ["Title", "Status", "Sub-issues progress", "Start date"];
    let gh = fake(&answer(Some(&fields), &[]), 0);
    let error = run_step(&gh, &existing(Portfolio), false)
        .0
        .expect_err("no field");
    assert_eq!(
        error.to_string(),
        "view Initiatives: the project has no field Target date"
    );
}
