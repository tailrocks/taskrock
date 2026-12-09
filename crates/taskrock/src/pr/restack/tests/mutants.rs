//! Round 8, decision 5: the two round-7 mutants that survived, each pinned by a direct test.
#![cfg(unix)]

use std::{ffi::OsString, fs, os::unix::fs::symlink};

use crate::scratch::Scratch;

use super::super::{Remote, Token, sealed::Sealed, untrusted::Roots};
use super::http_remote::{DERIVED, TOKEN};
use super::operator_git::absolute_path;
use super::real_git::git;
use super::wrappers::executable;

/// Seal with `<out>/shim` first on `PATH`, then widen with `<out>/extra` as a new work tree.
fn widened(gh_into_extra: bool) -> Result<(), String> {
    let (tree, out) = (
        Scratch::new("mutants-tree").expect("tree"),
        Scratch::new("mutants-out").expect("out"),
    );
    assert!(git(tree.path(), &["init", "-q"]));
    let extra_gh = out.path().join("extra/bin/gh");
    executable(&extra_gh, "#!/bin/sh\nexit 1\n");
    let shim = out.path().join("shim");
    fs::create_dir_all(&shim).expect("shim");
    if gh_into_extra {
        symlink(&extra_gh, shim.join("gh")).expect("link");
    } else {
        executable(&shim.join("gh"), "#!/bin/sh\nexit 1\n");
    }
    let mut path = OsString::from(shim.as_os_str());
    path.push(":");
    path.push(absolute_path());
    let env = vec![(OsString::from("PATH"), path)];
    let roots = Roots::discover(tree.path())?;
    let sealed = Sealed::with_roots(&env, tree.path(), roots.clone())?;
    let mut wider = roots;
    wider.add_tree(&out.path().join("extra"));
    sealed.widen(wider).map(drop)
}

/// M5a: `widen` checks the pinned `gh` again, so a `gh` that resolves into a root only Git
/// reported is refused, and one outside it is kept.
#[test]
fn m5a_widen_checks_the_pinned_gh_again() {
    let refused = widened(true);
    assert!(
        refused
            .as_ref()
            .is_err_and(|why| why.contains("shim/gh") && why.contains("extra/bin/gh")),
        "{refused:?}"
    );
    assert_eq!(widened(false), Ok(()), "control: a gh outside the new root");
}

/// M5b: the token header is scoped to the remote's URL and is the only header, with redirects
/// off: no request to any other URL can carry it.
#[test]
fn m5b_the_token_header_is_scoped_to_the_remote_url() {
    let remote = Remote::new(DERIVED.to_owned(), Token::parse(TOKEN).expect("token"));
    let settings = remote.settings();
    let headers: Vec<&str> = settings
        .iter()
        .map(|(key, _)| key.as_str())
        .filter(|key| key.to_lowercase().ends_with("extraheader"))
        .collect();
    assert_eq!(headers, ["http.https://github.com/o/r.git.extraHeader"]);
    let get = |name: &str| {
        settings
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, v)| v.as_str())
    };
    assert_eq!(get("http.followRedirects"), Some("false"));
}
