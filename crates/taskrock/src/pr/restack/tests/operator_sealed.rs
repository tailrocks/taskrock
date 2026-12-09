//! Round-3 findings: the sealed environment (PATH read once, canonical, deduplicated), every
//! operator settings in `.git/config`, and the config of initialized submodules. Each test fails when the rule it names is removed.
use std::{
    ffi::OsString,
    fs,
    os::unix::fs::{PermissionsExt, symlink},
    path::Path,
    time::SystemTime,
};

use super::operator_git::{
    FAIL, Fixture, NO_ATTRIBUTES, SSH, absolute_path, commit, path_with, rev,
};
use super::real_git::git;
use super::wrappers::check_served;

fn plant_on_main(fx: &Fixture, file: &str, planted_marker: &Path) {
    let p = fx.path();
    assert!(git(&p, &["checkout", "-q", "main"]));
    let target = p.join(file);
    fs::create_dir_all(target.parent().expect("parent")).expect("directory");
    let body = format!(
        "#!/bin/sh\nprintf PLANTED >> '{}'\nexit 1\n",
        planted_marker.display()
    );
    fs::write(&target, body).expect("planted program");
    fs::set_permissions(&target, fs::Permissions::from_mode(0o755)).expect("chmod");
    commit(&p, &[file], "main adds tools");
    let bare = fx.bare().display().to_string();
    assert!(git(&p, &["push", "-q", "-f", &bare, "main:main"]));
    assert!(git(&p, &["checkout", "-q", "feat/child"]));
}

// Interrogate 2: a PATH entry behind a link that dangles when the check runs.

#[test]
fn refuses_a_path_entry_behind_a_dangling_intermediate_symlink() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let planted = fx.out.path().join("planted-marker");
    plant_on_main(&fx, "newtools/bin/git", &planted);
    let link = fx.out.path().join("link");
    symlink(fx.path().join("newtools"), &link).expect("symlink");
    let entry = format!("{}/bin", link.display());
    let result = fx.run(&[path_with(&entry)]);
    assert!(
        !planted.exists(),
        "a tracked program ran through PATH: {result:?}"
    );
    fx.assert_refused_unrun(&result, "PATH");
}

// Interrogate 3: the first of two PATH variables is checked, the last one is used.

#[test]
fn a_duplicated_path_variable_cannot_hide_a_work_tree_entry() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let real = absolute_path().to_string_lossy().into_owned();
    let clean = real.clone();
    let dirty = format!("{}/shimssh:{real}", fx.path().display());
    let env: Vec<(OsString, OsString)> = vec![
        ("PATH".into(), clean.into()),
        ("HOME".into(), fx.out.path().into()),
        ("GIT_TERMINAL_PROMPT".into(), "0".into()),
        ("PATH".into(), dirty.into()),
    ];
    let result = fx.run_raw(env);
    let seen = fs::read_to_string(fx.marker()).unwrap_or_default();
    assert!(
        !seen.contains("ran"),
        "the tracked shimssh/ssh ran: {result:?}"
    );
    fx.assert_refused_unrun(&result, "PATH");
}

// Interrogate 6: `.git/config` is operator-owned and validated, not refused by key family.

#[test]
fn a_data_key_in_the_repository_config_is_accepted() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("diff.algorithm", "patience");
    fx.config("credential.username", "someone");
    let result = fx.run(&[]);
    check_served(&fx, &result).expect("served");
}

// Interrogate 8 and security review 2: `git status` reads the config of every submodule.

#[test]
fn a_filter_in_an_initialized_submodule_config_never_runs() {
    let mut fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let p = fx.path();
    let source = fx.out.path().join("subsrc");
    fs::create_dir_all(&source).expect("source");
    assert!(git(&source, &["init", "-q", "-b", "main"]));
    fs::write(source.join("file"), "s\n").expect("file");
    assert!(git(&source, &["config", "user.email", "t@example.com"]));
    assert!(git(&source, &["config", "user.name", "T"]));
    commit(&source, &["file"], "s");
    let text = source.display().to_string();
    assert!(git(
        &p,
        &[
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "-q",
            "add",
            &text,
            "sub"
        ]
    ));
    assert!(git(&p, &["commit", "-qm", "add sub"]));
    fx.old = rev(&p);
    let bare = fx.bare().display().to_string();
    assert!(git(
        &p,
        &["push", "-q", "-f", &bare, "feat/child:feat/child"]
    ));
    assert!(git(
        &p.join("sub"),
        &["config", "filter.x.clean", "../prog"]
    ));
    let info = p.join(".git/modules/sub/info");
    fs::create_dir_all(&info).expect("info");
    fs::write(info.join("attributes"), "* filter=x\n").expect("attributes");
    let later = SystemTime::now() + std::time::Duration::from_secs(3600);
    fs::File::options()
        .write(true)
        .open(p.join("sub/file"))
        .and_then(|file| file.set_modified(later))
        .expect("mtime");
    fx.assert_plant_runs(&["status", "--porcelain", "--ignore-submodules=none"]);
    let result = fx.run(&[]);
    fx.assert_never_ran(&result);
}
