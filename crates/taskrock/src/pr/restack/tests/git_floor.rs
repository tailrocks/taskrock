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
