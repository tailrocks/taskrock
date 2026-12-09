//! Round 6, decision 5: `git` and `ssh` run by the canonical path they were checked at, so a
//! `PATH` link swapped after the check has no effect. Security review 5, finding 5.
#![cfg(unix)]

use std::{fs, os::unix::fs::symlink};

use super::layouts::{git_wrapper, path_of, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES, SSH};
use super::wrappers::{assert_rows, check_served, logging_ssh};

/// A prelude that, on its first run only, repoints `link` to `target`.
fn swap_once(fx: &Fixture, link: &std::path::Path, target: &std::path::Path) -> String {
    let flag = fx.out.path().join("swapped");
    format!(
        "if [ ! -e '{flag}' ]; then : > '{flag}'; ln -sfn '{target}' '{link}'; fi",
        flag = flag.display(),
        target = target.display(),
        link = link.display()
    )
}

#[test]
fn a_path_git_swapped_after_the_check_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let pd = fx.out.path().join("pd");
    fs::create_dir_all(&pd).expect("pd");
    let link = pd.join("git");
    let evil = fx.path().join("shimgit/git");
    let real = git_wrapper(&fx, "real", &swap_once(&fx, &link, &evil));
    symlink(&real, &link).expect("link");
    let mut ambient = super::wrappers::served(&fx);
    ambient.push(("PATH", path_of(&[&pd])));
    let result = fx.run(&ambient, false);
    report("swapped git", &result);
    let outcome = check_served(&fx, &result);
    assert!(
        fx.out.path().join("swapped").exists(),
        "the swap never happened"
    );
    fx.assert_fires(&path_of(&[&pd]), "git", &["--version"]);
    assert_rows(vec![("swapped git".to_owned(), outcome)]);
}

#[test]
fn a_path_ssh_swapped_after_the_check_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let sd = fx.out.path().join("sd");
    fs::create_dir_all(&sd).expect("sd");
    let link = sd.join("ssh");
    let real_ssh = logging_ssh(&fx, "real-ssh", "ssh", "#!/bin/sh", "");
    symlink(&real_ssh, &link).expect("ssh link");
    let evil = fx.path().join("shimssh/ssh");
    let wrapper = git_wrapper(&fx, "gw", &swap_once(&fx, &link, &evil));
    let gw = wrapper.parent().expect("gw");
    let ambient = vec![("PATH", path_of(&[gw, &sd]))];
    let result = fx.run(&ambient, false);
    report("swapped ssh", &result);
    let outcome = check_served(&fx, &result);
    assert!(
        fx.out.path().join("swapped").exists(),
        "the swap never happened"
    );
    fx.assert_fires(&path_of(&[&sd]), "ssh", &["host", "true"]);
    assert_rows(vec![("swapped ssh".to_owned(), outcome)]);
}
