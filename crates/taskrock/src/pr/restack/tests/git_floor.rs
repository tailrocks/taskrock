//! Restack runs on the Git it advertises (`MIN_GIT`). Git 2.41 rejects `--end-of-options`
//! after `checkout --detach`, so that call takes a validated object id instead (`replay`).
#![cfg(unix)]

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::layouts::{calls, logging_git, path_of, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};

/// G1: the detach call is `checkout -q --detach <full lowercase hex oid>`, with no
/// `--end-of-options`, which a validated oid does not need.
#[test]
fn g1_the_detach_call_carries_a_validated_oid() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let (bin, log) = logging_git(&fx, "okbin", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("G1", &result);
    let detach: Vec<String> = calls(&log)
        .into_iter()
        .filter(|call| call.contains("checkout"))
        .collect();
    let wanted = format!("checkout -q --detach {}", fx.old);
    assert!(
        fx.old.len() == 40 && fx.old.chars().all(|c| c.is_ascii_hexdigit()),
        "fixture old head {:?} is not a full hex id",
        fx.old
    );
    assert_eq!(detach, vec![wanted], "result {result:?}");
}

/// G2: `range-diff` takes no `--end-of-options` on Git 2.41 (it counts it as a range), so both
/// ranges are words that cannot start with `-`: a full hex id or `refs/remotes/...`.
#[test]
fn g2_the_range_diff_call_has_two_ranges_that_cannot_be_options() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let (bin, log) = logging_git(&fx, "okbin", "");
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient: vec![("PATH", path_of(&[&bin]))],
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("G2", &result);
    let ranges: Vec<String> = calls(&log)
        .into_iter()
        .filter(|call| call.starts_with("range-diff"))
        .collect();
    let words: Vec<Vec<&str>> = ranges
        .iter()
        .map(|call| call.split(' ').collect())
        .collect();
    let shape = |call: &Vec<&str>| {
        call.len() == 5
            && call[..3] == ["range-diff", "--no-color", "--no-textconv"]
            && call[3..].iter().all(|range| !range.starts_with('-'))
    };
    assert!(
        words.len() == 1 && words.iter().all(shape),
        "range-diff calls {ranges:?}, result {result:?}"
    );
}
