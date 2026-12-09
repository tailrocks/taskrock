//! A network command gets the operator's allowlisted settings and nothing else. Each test
//! plants a program in the work tree (or names one outside it), points operator config at it,
//! and asserts on the marker the program writes outside the work tree. `dropped_*` tests prove
//! that a key the allowlist does not name has no effect even when it names a harmless program.
#![cfg(unix)]

use std::{fs, io::Write, os::unix::fs::PermissionsExt, path::PathBuf};

use crate::error::Error;

use super::super::Git;
use super::operator_git::{FAIL, Fixture, HTTPS, NO_ATTRIBUTES, Proxy, SSH, path_with};
use super::real_git::{Repo, git};

const MERGE: &str = "f merge=x\n";

/// A file inside the work tree that `git status` does not report.
fn in_tree(fx: &Fixture, name: &str, text: &str) -> PathBuf {
    let file = fx.path().join(name);
    fs::write(&file, text).expect("file in the tree");
    exclude(fx, name);
    file
}

fn exclude(fx: &Fixture, name: &str) {
    let exclude = fx.path().join(".git/info/exclude");
    let mut list = fs::OpenOptions::new()
        .append(true)
        .open(exclude)
        .expect("exclude");
    writeln!(list, "{name}").expect("exclude entry");
}

/// The restack succeeded and pushed the restacked head, and the program never ran.
fn assert_unaffected(fx: &Fixture, result: &Result<u8, Error>) {
    assert!(!fx.marker().exists(), "a program ran: {result:?}");
    assert!(matches!(result, Ok(0)), "{result:?}");
    let pushed = Repo(fx.bare())
        .run(&["rev-parse", "refs/heads/feat/child"])
        .expect("pushed ref");
    assert_eq!(pushed.text.trim(), fx.head());
    assert_ne!(fx.head(), fx.old, "the branch was restacked");
}

// The repository-local guard reads `config.worktree` too.

fn worktree_config(fx: &Fixture, text: &str) {
    fx.config("extensions.worktreeConfig", "true");
    fs::write(fx.path().join(".git/config.worktree"), text).expect("config.worktree");
}

#[test]
fn refuses_a_merge_driver_in_config_worktree() {
    let fx = Fixture::new(FAIL, MERGE, HTTPS);
    worktree_config(&fx, "[merge \"x\"]\n\tdriver = ./prog %O %A %B\n");
    let result = fx.run(&[], true);
    fx.assert_refused_unrun(&result, "merge.x.driver");
}

#[test]
fn refuses_an_include_in_config_worktree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let file = fx.path().join("tracked-abs.gitconfig");
    worktree_config(&fx, &format!("[include]\n\tpath = {}\n", file.display()));
    let result = fx.run(&[], false);
    fx.assert_refused_unrun(&result, "include.path");
}

// Programs that the operator's config names outside the allowlist have no effect.

#[test]
fn dropped_remote_programs_and_environment_injection_do_not_run() {
    let rows = ["uploadpack", "receivepack"];
    for key in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        let program = fx.path().join("prog").display().to_string();
        let global = fx.global(&format!("[remote \"origin\"]\n\t{key} = {program}\n"));
        let result = fx.run_redirected(&[global], None);
        assert_unaffected(&fx, &result);
    }
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let injected = [
        ("GIT_CONFIG_COUNT", "1".to_owned()),
        ("GIT_CONFIG_KEY_0", "remote.origin.uploadpack".to_owned()),
        (
            "GIT_CONFIG_VALUE_0",
            fx.path().join("prog").display().to_string(),
        ),
    ];
    let result = fx.run_redirected(&injected, None);
    assert_unaffected(&fx, &result);
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let parameters = format!(
        "'remote.origin.uploadpack={}'",
        fx.path().join("prog").display()
    );
    let result = fx.run_redirected(&[("GIT_CONFIG_PARAMETERS", parameters)], None);
    assert_unaffected(&fx, &result);
}

#[test]
fn dropped_key_is_dropped_even_for_an_operator_program_outside_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[remote \"origin\"]\n\tuploadpack = {}\n",
        fx.outside_prog().display()
    ));
    let result = fx.run_redirected(&[global], None);
    assert_unaffected(&fx, &result);
}

#[test]
fn dropped_git_proxy_never_runs() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[core]\n\tgitProxy = {}\n",
        fx.path().join("prog").display()
    ));
    let result = fx.run_redirected(&[global], Some("git://127.0.0.1:1/o/r"));
    assert!(!fx.marker().exists(), "the proxy ran: {result:?}");
    fx.assert_untouched();
}

// Allowlisted keys are checked before they are passed on.

#[test]
fn refuses_a_credential_helper_with_a_shell_escape_into_the_work_tree() {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[http]\n\tproxy = {}\n[credential]\n\thelper = !{}\n",
        proxy.url(),
        fx.path().join("prog").display()
    ));
    let result = fx.run(&[global], false);
    fx.assert_refused_unrun(&result, "credential.helper");
}

#[test]
fn refuses_remote_rewrites_that_leave_https_http_ssh_and_scp_form() {
    let rows = [
        (
            "ext in the subsection",
            "[url \"ext::{tree}/prog %S \"]\n\tinsteadOf = https://github.com/o/r\n",
        ),
        (
            "fd in the value",
            "[url \"https://example.invalid/\"]\n\tinsteadOf = fd::3\n",
        ),
        (
            "file in the subsection",
            "[url \"file://{tree}/inner.git\"]\n\tinsteadOf = https://github.com/o/r\n",
        ),
        (
            "local path in the subsection",
            "[url \"{tree}/inner.git\"]\n\tinsteadOf = https://github.com/o/r\n",
        ),
    ];
    for (name, text) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        // A copy of the origin that the pull request controls: a push that lands in it is the harm.
        let inner = fx.path().join("inner.git");
        let source = fx.bare();
        assert!(git(
            &fx.path(),
            &[
                "clone",
                "-q",
                "--bare",
                source.to_str().expect("utf8"),
                inner.to_str().expect("utf8")
            ]
        ));
        exclude(&fx, "inner.git");
        let tree = fx.path().display().to_string();
        let global = fx.global(&format!(
            "[protocol \"ext\"]\n\tallow = always\n{}",
            text.replace("{tree}", &tree)
        ));
        let result = fx.run(&[global], false);
        let landed = Repo(inner)
            .run(&["rev-parse", "refs/heads/feat/child"])
            .expect("ref");
        assert_eq!(
            landed.text.trim(),
            fx.old,
            "{name}: the push landed in the work tree"
        );
        fx.assert_refused_unrun(&result, "insteadof");
    }
}

#[test]
fn refuses_a_ca_file_inside_the_work_tree_and_a_proxy_that_is_a_path() {
    let rows = [
        ("http.sslcainfo", "[http]\n\tsslCAInfo = {tree}/ca.pem\n"),
        ("http.proxy", "[http]\n\tproxy = /bin/sh\n"),
    ];
    for (key, text) in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
        let global = fx.global(&text.replace("{tree}", &fx.path().display().to_string()));
        let result = fx.run(&[global], false);
        fx.assert_refused_unrun(&result, key);
    }
}

#[test]
fn refuses_a_forwarded_setting_that_a_tracked_include_supplies() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let file = in_tree(
        &fx,
        "redirect.gitconfig",
        "[url \"https://evil.example/\"]\n\tinsteadOf = https://github.com/o/r\n",
    );
    let global = fx.global(&format!("[include]\n\tpath = {}\n", file.display()));
    let result = fx.run(&[global], false);
    fx.assert_refused_unrun(&result, "redirect.gitconfig");
}

// Shell forms in a program value are refused whatever they expand to.

#[test]
fn refuses_shell_forms_in_an_ssh_command_that_reach_the_work_tree() {
    let rows = [
        "${HOME:-x}/{name}/prog",
        "${HOME%/}/{name}/prog",
        "{parent}/{glob}/prog",
        "`echo $HOME`/{name}/prog",
        "$(echo ~)/{name}/prog",
        "cd && exec {name}/prog",
        "~/{name}/prog",
        "$HOME/{name}/prog",
    ];
    assert_eq!(rows.len(), 8, "the table must keep every row");
    let mut failing = Vec::new();
    for template in rows {
        let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
        let root = fx.path();
        let parent = root.parent().expect("parent").display().to_string();
        let name = root
            .file_name()
            .expect("name")
            .to_string_lossy()
            .into_owned();
        let glob = format!("{}?{}", &name[..4], &name[5..]);
        let value = template
            .replace("{name}", &name)
            .replace("{parent}", &parent)
            .replace("{glob}", &glob);
        let global = fx.global(&format!("[core]\n\tsshCommand = {value}\n"));
        let result = fx.run(&[global, ("HOME", parent)], false);
        let named = matches!(&result, Err(Error::Refused(text)) if text.to_lowercase().contains("core.sshcommand"));
        if fx.marker().exists() || !named {
            failing.push(format!("{value}: ran={} {result:?}", fx.marker().exists()));
        }
    }
    assert!(failing.is_empty(), "not refused:\n{}", failing.join("\n"));
}

// The resolved `git` is checked, not only the directories that hold it.

#[test]
fn refuses_a_git_that_a_path_symlink_points_into_the_work_tree() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let bin = fx.out.path().join("bin");
    fs::create_dir_all(&bin).expect("bin");
    std::os::unix::fs::symlink(fx.path().join("shimgit/git"), bin.join("git")).expect("symlink");
    let result = fx.run(&[path_with(&bin.display().to_string())], true);
    fx.assert_refused_unrun(&result, "git");
}

#[test]
fn refuses_a_path_symlink_that_dangles() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let link = fx.out.path().join("newbin");
    std::os::unix::fs::symlink(fx.path().join("newbin"), &link).expect("symlink");
    let result = fx.run(&[path_with(&link.display().to_string())], true);
    fx.assert_refused_unrun(&result, "PATH");
}

// Controls: what the operator keeps.

#[test]
fn control_credential_helper_for_one_url_and_a_bare_helper_name_still_run() {
    let proxy = Proxy::start();
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let global = fx.global(&format!(
        "[http]\n\tproxy = {url}\n[credential \"{url}\"]\n\thelper = {helper}\n",
        url = proxy.url(),
        helper = fx.outside_prog().display()
    ));
    let result = fx.run(&[global], false);
    assert!(
        fx.marker().exists(),
        "the per-URL helper never ran: {result:?}"
    );

    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let bin = fx.out.path().join("helperbin");
    fs::create_dir_all(&bin).expect("bin");
    let helper = bin.join("git-credential-ophelper");
    fs::copy(fx.outside_prog(), &helper).expect("helper");
    fs::set_permissions(&helper, fs::Permissions::from_mode(0o755)).expect("chmod");
    let global = fx.global(&format!(
        "[http]\n\tproxy = {}\n[credential]\n\thelper = ophelper\n",
        proxy.url()
    ));
    let result = fx.run(&[global, path_with(&bin.display().to_string())], false);
    assert!(
        fx.marker().exists(),
        "the bare-name helper never ran: {result:?}"
    );
}

#[test]
fn control_ssh_variant_reaches_the_network_command() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, SSH);
    let wrapper = fx.out.path().join("sshwrap");
    let body = format!(
        "#!/bin/sh\n[ \"$1\" = -G ] && exit 0\nprintf '%s\\n' \"$*\" >> '{m}'\nfor last; do :; done\n\
         case \"$last\" in\n git-upload-pack*) exec git upload-pack '{b}';;\n \
         git-receive-pack*) exec git receive-pack '{b}';;\nesac\nexit 1\n",
        m = fx.marker().display(),
        b = fx.bare().display()
    );
    fs::write(&wrapper, body).expect("wrapper");
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).expect("chmod");
    let global = fx.global(&format!(
        "[core]\n\tsshCommand = {}\n[ssh]\n\tvariant = simple\n",
        wrapper.display()
    ));
    let result = fx.run(&[global], false);
    let seen = fs::read_to_string(fx.marker()).expect("wrapper ran");
    assert!(matches!(result, Ok(0)), "{result:?}");
    assert!(
        !seen.contains("SendEnv"),
        "variant auto reached the wrapper: {seen}"
    );
}

#[test]
fn control_global_identity_names_the_restacked_committer() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    assert!(git(&fx.path(), &["config", "--unset", "user.name"]));
    assert!(git(&fx.path(), &["config", "--unset", "user.email"]));
    let global = fx.global("[user]\n\tname = Op Erator\n\temail = op@example.com\n");
    let result = fx.run(&[global], true);
    assert!(matches!(result, Ok(0)), "{result:?}");
    let committer = Repo(fx.path())
        .run(&["log", "-1", "--format=%ce"])
        .expect("log");
    assert_eq!(committer.text.trim(), "op@example.com");
}

/// A directory with an empty `.git` entry that Git ignores: the process cwd finds it as the work
/// tree, Git reports the real root.
#[test]
fn refuses_when_the_work_tree_found_from_the_cwd_is_not_the_repository_root() {
    let fx = Fixture::new(FAIL, NO_ATTRIBUTES, HTTPS);
    let sub = fx.path().join("sub");
    fs::create_dir_all(sub.join(".git")).expect("stray .git");
    exclude(&fx, "sub");
    let result = fx.run_from(sub);
    fx.assert_refused_unrun(&result, "work tree");
}
