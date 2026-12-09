//! Round 6, decisions 2 and 7: forwarded settings travel as `GIT_CONFIG_*` pairs, so a key and
//! its value never run together and nothing shows in `ps`; a subsection holding `=` is refused;
//! a bare boolean means true; a refusal never prints URL userinfo. Interrogate 2 and 4,
//! security review 5 findings 3 and 6.
#![cfg(unix)]

use std::{fs, process::Command};

use super::layouts::report;
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path};
use super::wrappers::check_served;

// Implementation check (test review amendment 6): the value Git reads for the fetch spawn,
// with that spawn's own arguments and environment. No TLS server is in the harness.

// A guard, green at 4d7f38b: the operator's own `GIT_CONFIG_COUNT` never reaches a spawn,
// whatever the restack itself sets there.

#[test]
fn operator_config_count_never_reaches_a_spawn() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let vars = [
        ("GIT_CONFIG_COUNT", "1".to_owned()),
        ("GIT_CONFIG_KEY_0", "core.sshCommand".to_owned()),
        ("GIT_CONFIG_VALUE_0", fx.tracked_prog()),
    ];
    let control = Command::new("git")
        .args(["ls-remote", "origin"])
        .env_clear()
        .env("PATH", absolute_path())
        .env("HOME", fx.out.path())
        .envs(vars.iter().map(|(n, v)| (*n, v.as_str())))
        .current_dir(fx.path())
        .output();
    assert!(fx.marker().exists(), "control ran nothing: {control:?}");
    fs::remove_file(fx.marker()).expect("clear");
    let mut ambient: Vec<(&str, String)> = Vec::new();
    ambient.extend(vars);
    let result = fx.run(&ambient);
    report("operator GIT_CONFIG_COUNT", &result);
    check_served(&fx, &result).expect("served, the plant never ran");
}
