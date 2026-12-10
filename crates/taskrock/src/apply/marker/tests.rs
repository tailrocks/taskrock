//! Tests of the marker keys.

use super::marker_key;

#[test]
fn marker_key_skips_malformed_marker_before_valid_one() {
    let body = "Example: <!-- taskrock:plan: -->\n\n<!-- taskrock:plan:T01 -->";
    assert_eq!(marker_key(body, "plan"), Some("T01".to_owned()));
}
