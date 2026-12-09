//! The operator keeps hooks in the pull request's tree through global config, by absolute path.
//! The rebase, fetch and push read no global config, so none of them runs, and the restack
//! still pushes.
#![cfg(unix)]

use std::fs;

use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH};
use super::wrappers::check_served;

#[test]
fn rebase_does_not_run_hooks_from_the_pr_branch() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let hook = format!(
        "#!/bin/sh\nrm -f ignored-data\nprintf ran >> '{}'\n",
        fx.marker().display()
    );
    let events = [
        "post-rewrite",
        "pre-rebase",
        "post-checkout",
        "pre-push",
        "reference-transaction",
    ];
    let files: Vec<(String, &str)> = events
        .iter()
        .map(|event| (format!(".githooks/{event}"), hook.as_str()))
        .collect();
    let files: Vec<(&str, &str)> = files.iter().map(|(n, t)| (n.as_str(), *t)).collect();
    fx.track(&files);
    fs::write(fx.path().join("ignored-data"), "local data").expect("ignored file");
    let global = fx.global(&format!(
        "[core]\n\thooksPath = {}\n",
        fx.path().join(".githooks").display()
    ));
    let result = fx.run(&[global]);
    check_served(&fx, &result).expect("served");
    assert_eq!(
        fs::read_to_string(fx.path().join("ignored-data")).expect("ignored file remains"),
        "local data"
    );
}
