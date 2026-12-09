//! Round 7, interrogate 6 finding 6: "inside" is the same file, not the same spelling. On macOS
//! `/System/Volumes/Data/<path>` is a firmlink spelling of `<path>` that `realpath` keeps.
#![cfg(target_os = "macos")]

use std::{fs, path::Path};

use super::http_remote::{DERIVED, Mode, Run, Server};
use super::ignored_settings::check;
use super::layouts::{path_of, refused_unrun, report};
use super::operator_git::{FAIL, Fixture, NO_ATTRIBUTES};
use super::wrappers::assert_rows;

/// The firmlink spelling of `path`.
fn firm(path: &Path) -> String {
    let canonical = fs::canonicalize(path).expect("canonical");
    let spelled = format!("/System/Volumes/Data{}", canonical.display());
    assert!(
        Path::new(&spelled).exists(),
        "no firmlink spelling: {spelled}"
    );
    spelled
}

fn refused_row(
    name: &str,
    fx: &Fixture,
    ambient: Vec<(&'static str, String)>,
    text: &str,
) -> (String, Result<(), String>) {
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient,
        server: Some(&server),
        ..Run::default()
    }
    .go(fx);
    report(name, &result);
    (name.to_owned(), refused_unrun(fx, &result, &[text]))
}

#[test]
fn i1_a_firmlink_path_entry_into_the_tree_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let entry = format!("{}/shimgit", firm(&fx.path()));
    fx.assert_fires(&entry, "git", &["version"]);
    let text = format!(
        "PATH entry {entry} is a dangling link or inside the work tree; restack refuses it"
    );
    let row = refused_row(
        "I1 PATH firmlink",
        &fx,
        vec![("PATH", path_of(&[Path::new(&entry)]))],
        &text,
    );
    assert_rows(vec![row]);
}

#[test]
fn i_pin_a_path_entry_in_another_case_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let entry = format!("{}/SHIMGIT", fx.path().display());
    fx.assert_fires(&entry, "git", &["version"]);
    let text = format!(
        "PATH entry {entry} is a dangling link or inside the work tree; restack refuses it"
    );
    let row = refused_row(
        "I-pin PATH case",
        &fx,
        vec![("PATH", path_of(&[Path::new(&entry)]))],
        &text,
    );
    assert_rows(vec![row]);
}

#[test]
fn i3_a_firmlink_ca_file_into_the_tree_is_refused() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fx.track(&[("ca.pem", "tracked\n")]);
    let mut rows = Vec::new();
    for var in ["GIT_SSL_CAINFO", "SSL_CERT_FILE"] {
        let value = format!("{}/ca.pem", firm(&fx.path()));
        let text = format!("{var} is refused: \"{value}\" is inside the work tree");
        rows.push(refused_row(
            &format!("I3 {var} firmlink"),
            &fx,
            vec![(var, value)],
            &text,
        ));
        fx.reset_origin();
    }
    assert_rows(rows);
}

#[test]
fn i4_a_firmlink_tmpdir_into_the_tree_is_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    fs::create_dir_all(fx.path().join("tmp")).expect("tmp");
    let value = format!("{}/tmp", firm(&fx.path()));
    let text = format!("TMPDIR is refused: \"{value}\" is inside the work tree");
    assert_rows(vec![refused_row(
        "I4 TMPDIR firmlink",
        &fx,
        vec![("TMPDIR", value)],
        &text,
    )]);
}

#[test]
fn it_firmlink_spellings_outside_the_tree_are_served() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, DERIVED);
    let bin = fx.out.path().join("okbin");
    fs::create_dir_all(&bin).expect("okbin");
    let ca = fx.out.path().join("ca.pem");
    fs::write(&ca, "outside\n").expect("ca");
    let ambient = vec![
        ("PATH", path_of(&[Path::new(&firm(&bin))])),
        ("GIT_SSL_CAINFO", firm(&ca)),
    ];
    let server = Server::start(fx.out.path(), Mode::Open);
    let result = Run {
        ambient,
        server: Some(&server),
        ..Run::default()
    }
    .go(&fx);
    report("I-T firmlink spellings outside", &result);
    assert_rows(vec![("I-T".to_owned(), check(&fx, &server, &result, None))]);
}
