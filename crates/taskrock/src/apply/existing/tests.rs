//! Tests of the lookup of the existing issues.

use crate::apply::create_issues;
use crate::draft::parse;
use crate::gh::FakeGh;

use super::super::tests::{
    all_existing, base, created, folder, has_call, not_found, options, post_bodies,
};

#[test]
fn existing_scan_reads_a_repository_once_across_ascii_casing() {
    let mut draft = parse::read(&folder()).expect("draft");
    draft.issues[1].repo = "TAILROCKS/HOLLA".to_owned();
    let fake = FakeGh::new()
        .ok("issues?state=all", "[[]]")
        .fail("holla/issues/1", "gh: Not Found (HTTP 404)")
        .fail("holla/issues/2", "gh: Not Found (HTTP 404)")
        .fail("holla/issues/3", "gh: Not Found (HTTP 404)");
    let result = super::find_existing(&fake, &draft);
    assert!(result.is_ok(), "the listing and missing lookups complete");
    let listings = fake
        .calls()
        .iter()
        .filter(|(call, _)| call.contains("issues?state=all"))
        .count();
    assert_eq!(listings, 1, "one listing per repository");
}

#[test]
fn existing_markers_send_no_post() {
    let gh = all_existing();
    let (_, map, lines) = create_issues(&gh, &folder(), &options()).expect("apply succeeds");
    assert!(!has_call(&gh, "POST"), "nothing is created: {lines:?}");
    assert_eq!(
        lines,
        [
            "exists  #21 I1 CSV export everywhere",
            "exists  #22 E1 CSV export",
            "exists  #23 T01 Add CSV rendering to the report command",
            "exists  #24 T02 Add `--format csv` to the report command",
        ]
    );
    assert_eq!(map["T01"].link.number, 23);
    assert_eq!(map["T01"].id, 203);
}

#[test]
fn late_issue_after_empty_listing_creates_the_others() {
    let gh = created(
        not_found(
            base().ok("issues?state=all", "[[]]").ok(
                "holla/issues/1",
                r#"{"number":1,"id":50,"body":"late\n\n<!-- taskrock:holla-csv:T01 -->"}"#,
            ),
            2,
        ),
        11,
    );
    let (_, map, lines) = create_issues(&gh, &folder(), &options()).expect("apply succeeds");
    assert_eq!(
        lines,
        [
            "created #11 I1 CSV export everywhere",
            "created #12 E1 CSV export",
            "exists  #1 T01 Add CSV rendering to the report command",
            "created #13 T02 Add `--format csv` to the report command",
        ]
    );
    assert_eq!(post_bodies(&gh).len(), 3, "T01 already exists");
    assert_eq!(map["T01"].id, 50, "the late issue is kept");
}

#[test]
fn three_missing_answers_end_the_look_past_the_listing() {
    let gh = created(
        not_found(
            base().ok(
                "issues?state=all",
                r#"[[{"number":5,"id":55,"body":"no marker"}]]"#,
            ),
            6,
        ),
        11,
    );
    let (_, _, lines) = create_issues(&gh, &folder(), &options()).expect("apply succeeds");
    assert_eq!(
        lines,
        [
            "created #11 I1 CSV export everywhere",
            "created #12 E1 CSV export",
            "created #13 T01 Add CSV rendering to the report command",
            "created #14 T02 Add `--format csv` to the report command",
        ]
    );
    assert_eq!(post_bodies(&gh).len(), 4, "every issue is created");
    assert!(
        !has_call(&gh, "holla/issues/9"),
        "no fourth look past the listing"
    );
}

#[test]
fn deleted_issue_counts_as_missing_in_the_look_past_the_listing() {
    let gh = base()
        .ok("issues?state=all", r#"[[{"number":5,"id":55,"body":"x"}]]"#)
        .fail("holla/issues/6", "gh: This issue was deleted (HTTP 410)");
    let gh = created(not_found(gh, 7), 11);
    let (_, _, lines) = create_issues(&gh, &folder(), &options()).expect("apply succeeds");
    assert_eq!(lines.len(), 4, "every issue is created: {lines:?}");
}
