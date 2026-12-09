//! Round-3 findings: the sealed environment (PATH read once, canonical, deduplicated), every
//! word of a program value, operator settings in `.git/config`, `GIT_SSH` as one path, and
//! the config of initialized submodules. Each test fails when the rule it names is removed.
use std::{os::unix::fs::symlink, time::SystemTime};

use super::*;

fn names(result: &Result<u8, Error>, key: &str) -> bool {
    matches!(result, Err(Error::Refused(text)) if text.to_lowercase().contains(&key.to_lowercase()))
}

/// The restack pushed the restacked head through the operator's ssh wrapper.
fn assert_pushed(fx: &Fixture, result: &Result<u8, Error>) {
    assert!(matches!(result, Ok(0)), "{result:?}");
    let seen = fs::read_to_string(fx.marker()).expect("the wrapper ran");
    assert!(seen.contains("git-receive-pack"), "{seen}");
    assert_ne!(fx.head(), fx.old, "the branch was restacked");
}

/// Operator settings that let the `ssh` on `PATH` (a wrapper outside the tree) serve the origin.
fn served(fx: &Fixture) -> Vec<(&'static str, String)> {
    let dir = fx.ssh_wrapper("shim", "ssh");
    let dir = dir.parent().expect("shim directory").display().to_string();
    vec![fx.global("[ssh]\n\tvariant = simple\n"), path_with(&dir)]
}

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
    plant_on_main(&fx, "newtools/bin/ssh", &planted);
    let link = fx.out.path().join("link");
    symlink(fx.path().join("newtools"), &link).expect("symlink");
    let entry = format!("{}/bin", link.display());
    let result = fx.run(
        &[fx.global("[ssh]\n\tvariant = simple\n"), path_with(&entry)],
        false,
    );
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
    let wrapper = fx.ssh_wrapper("shim", "ssh");
    let real = absolute_path().to_string_lossy().into_owned();
    let clean = format!("{}:{real}", wrapper.parent().expect("dir").display());
    let dirty = format!("{}/shimssh:{real}", fx.path().display());
    let env: Vec<(OsString, OsString)> = vec![
        ("PATH".into(), clean.into()),
        ("HOME".into(), fx.out.path().into()),
        (
            "GIT_CONFIG_GLOBAL".into(),
            fx.global("[ssh]\n\tvariant = simple\n").1.into(),
        ),
        ("GIT_TERMINAL_PROMPT".into(), "0".into()),
        ("PATH".into(), dirty.into()),
    ];
    let response = include_str!("../../../../../fixtures/pull-restack-open.json")
        .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{}\"", fx.old));
    let gh = FakeGh::new().ok("pulls/5", &response);
    let operator = OperatorGit {
        real: RealGit::with_env(env, Some(fx.path())),
        root: fx.path(),
        bare: None,
        redirect: None,
    };
    let result = super::super::super::run(&gh, &link(), Some(&fx.base), &operator);
    let seen = fs::read_to_string(fx.marker()).unwrap_or_default();
    assert!(
        !seen.contains("ran"),
        "the tracked shimssh/ssh ran: {result:?}"
    );
    fx.assert_refused_unrun(&result, "PATH");
}

// Interrogate 4 and security review 1: every word of a program value.

const WORDS: [&str; 11] = [
    "/bin/sh {t}/prog",
    "/usr/bin/env {t}/prog",
    "/usr/bin/env X=1 {t}/prog",
    "/bin/sh -o ProxyCommand={t}/prog",
    "/bin/sh -oProxyCommand={t}/prog",
    "/bin/sh -F {t}/tracked.gitconfig",
    "/bin/sh -F{t}/tracked.gitconfig",
    "/bin/sh -F tracked.gitconfig",
    "/bin/sh -F ../tracked.gitconfig",
    "/bin/sh prog",
    "/bin/sh Config=prog",
];

fn refused_rows(
    setting: impl Fn(&Fixture, &str) -> (Vec<(&'static str, String)>, String),
    key: &str,
) {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let mut failing = Vec::new();
    for template in WORDS {
        let value = template.replace("{t}", &fx.path().display().to_string());
        let (ambient, shown) = setting(&fx, &value);
        let result = fx.run(&ambient, false);
        if fx.marker().exists() || !names(&result, key) {
            failing.push(format!("{shown}: ran={} {result:?}", fx.marker().exists()));
            break;
        }
    }
    assert!(failing.is_empty(), "not refused:\n{}", failing.join("\n"));
}

#[test]
fn refuses_a_tracked_program_in_any_word_of_core_ssh_command() {
    refused_rows(
        |fx, value| {
            (
                vec![fx.global(&format!("[core]\n\tsshCommand = {value}\n"))],
                value.to_owned(),
            )
        },
        "core.sshcommand",
    );
}

#[test]
fn refuses_a_tracked_program_in_any_word_of_git_ssh_command() {
    refused_rows(
        |_, value| {
            (
                vec![("GIT_SSH_COMMAND", value.to_owned())],
                value.to_owned(),
            )
        },
        "GIT_SSH_COMMAND",
    );
}

#[test]
fn refuses_a_tracked_program_in_any_word_of_a_credential_helper() {
    refused_rows(
        |fx, value| {
            let text = format!("[credential]\n\thelper = {value}\n");
            (vec![fx.global(&text)], value.to_owned())
        },
        "credential",
    );
}

#[test]
fn accepts_plain_arguments_outside_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.ssh_wrapper("shim", "sshwrap");
    let text = format!(
        "[core]\n\tsshCommand = {} -o BatchMode=yes -F /dev/null\n[ssh]\n\tvariant = simple\n",
        wrapper.display()
    );
    let result = fx.run(&[fx.global(&text)], false);
    assert_pushed(&fx, &result);
}

// Interrogate 5: the form `gh auth setup-git` writes.

#[test]
fn accepts_a_bang_credential_helper_with_an_absolute_program_outside_the_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let helper = fx.out.path().join("gh");
    fs::write(&helper, "#!/bin/sh\nexit 0\n").expect("helper");
    fs::set_permissions(&helper, fs::Permissions::from_mode(0o755)).expect("chmod");
    let text = format!(
        "[credential \"https://github.com\"]\n\thelper =\n\thelper = !{} auth git-credential\n[ssh]\n\tvariant = simple\n",
        helper.display()
    );
    let dir = fx.ssh_wrapper("shim", "ssh");
    let dir = dir.parent().expect("dir").display().to_string();
    let result = fx.run(&[fx.global(&text), path_with(&dir)], false);
    assert_pushed(&fx, &result);
}

// Interrogate 6: `.git/config` is operator-owned and validated, not refused by key family.

#[test]
fn a_data_key_in_the_repository_config_is_accepted() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config("diff.algorithm", "patience");
    fx.config("credential.username", "someone");
    let result = fx.run(&served(&fx), false);
    assert_pushed(&fx, &result);
}

#[test]
fn an_ssh_command_outside_the_tree_in_the_repository_config_is_accepted() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.ssh_wrapper("shim", "sshwrap");
    fx.config("core.sshCommand", &wrapper.display().to_string());
    fx.config("ssh.variant", "simple");
    let result = fx.run(&[], false);
    assert_pushed(&fx, &result);
}

#[test]
fn a_program_in_the_repository_config_is_checked_word_by_word() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    fx.config(
        "core.sshCommand",
        &format!("/bin/sh {}/prog", fx.path().display()),
    );
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "core.sshcommand");
}

// Interrogate 7: `GIT_SSH` is one path, never split on whitespace.

#[test]
fn git_ssh_may_name_a_path_with_a_space() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.ssh_wrapper("My Tools", "ssh-wrap");
    let result = fx.run(
        &[
            fx.global("[ssh]\n\tvariant = simple\n"),
            ("GIT_SSH", wrapper.display().to_string()),
        ],
        false,
    );
    assert_pushed(&fx, &result);
}

#[test]
fn git_ssh_inside_the_work_tree_is_still_refused() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let inside = fx.path().join("prog").display().to_string();
    let result = fx.run(&[("GIT_SSH", inside)], false);
    fx.assert_refused_unrun(&result, "GIT_SSH");
}

// Interrogate 8 and security review 2: `git status` reads the config of every submodule.

#[test]
fn refuses_a_filter_in_an_initialized_submodule_config() {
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
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "filter.x.clean");
}

#[test]
fn refuses_a_tracked_program_in_a_url_scoped_credential_helper() {
    refused_rows(
        |fx, value| {
            let text = format!("[credential \"https://x.example\"]\n\thelper = {value}\n");
            (vec![fx.global(&text)], value.to_owned())
        },
        "credential",
    );
}
