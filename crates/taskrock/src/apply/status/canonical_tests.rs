use serde_json::json;

use crate::apply::status::set_statuses;
use crate::apply::tests::draft_and_found;

use super::super::tests::options;
use super::tests::{fake, item, patches};

#[test]
fn canonical_link_casing_still_sets_status() {
    let (draft, mut found) = draft_and_found("draft-triage", &[("T01", 12), ("B1", 13)]);
    found.get_mut("B1").expect("found bug").link.owner = "TAILROCKS".to_owned();
    let canonical = item(13, None);
    let mut content = canonical["content"].clone();
    content["html_url"] = json!("https://github.com/Tailrocks/holla/issues/13");
    let mut canonical = canonical;
    canonical["content"] = content;
    let gh = fake(&[canonical], &[item(13, Some("Triage"))]);
    let lines = set_statuses(&gh, &draft, &found, &options()).expect("statuses");
    assert_eq!(lines, ["status: #13 Triage"]);
    assert!(patches(&gh).iter().any(|call| call.contains("items/130")));
}
