use std::fs;

use crate::scratch::Scratch;

use super::support::{Script, gh, is_command, link, root};

#[test]
fn root_level_ignored_entry_from_subdirectory_refuses_before_rebase() {
    let folder = Scratch::new("restack-script-root").expect("scratch root");
    let root = folder.path();
    fs::create_dir(root.join("nested")).expect("nested directory");
    fs::create_dir(root.join("cache")).expect("root ignored directory");
    let git = Script::new("1: a = 1: b same", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call == "rev-parse --show-toplevel")
        .expect("repository root")
        .1
        .text = root.to_string_lossy().into_owned();
    set(&git, "ls-files -z --others", "cache/\0");
    set(
        &git,
        "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main",
        "cache/item\0",
    );
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("root collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
    let rooted_listing = format!(
        "-c core.hooksPath=/dev/null -c core.fsmonitor=false -C {} ls-files -z --others",
        root.display()
    );
    assert!(
        git.invocations
            .borrow()
            .iter()
            .any(|call| call.starts_with(&rooted_listing)),
        "Git ignored-file listing was not anchored at the root"
    );
    assert!(
        !git.calls
            .borrow()
            .iter()
            .any(|call| is_command(call, "rebase"))
    );
}
#[test]
fn origin_main_tag_cannot_shadow_the_remote_tracking_ref() {
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some("parent"), &git).expect("restack");
    let calls = git.calls.borrow();
    let main_calls: Vec<_> = calls.iter().filter(|call| call.contains("main")).collect();
    assert_ne!(main_calls.len(), 0);
    assert!(main_calls.iter().all(|call| {
        call.contains("refs/remotes/origin/main")
            && !call.split_whitespace().any(|arg| arg == "origin/main")
    }));
}

#[test]
fn repository_root_trailing_space_is_preserved() {
    let git = Script::new("1: a = 1: b same", true);
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call == "rev-parse --show-toplevel")
        .expect("repository root")
        .1
        .text = format!("{} \n", root());
    super::super::run(&gh(), &link(), Some("parent"), &git).expect("restack");
    assert!(
        git.invocations
            .borrow()
            .iter()
            .any(|call| call.starts_with(&format!(
                "-c core.hooksPath=/dev/null -c core.fsmonitor=false -C {}  ",
                root()
            ))),
        "the root's trailing space was trimmed"
    );
}

#[test]
fn empty_and_relative_repository_roots_are_refused() {
    for root in ["", "relative\n"] {
        let git = Script::new("1: a = 1: b same", true);
        set(&git, "rev-parse --show-toplevel", root);
        let error = super::super::run(&gh(), &link(), Some("parent"), &git)
            .expect_err("invalid repository root");
        assert!(error.to_string().contains("repository root"), "{error}");
        assert!(
            !git.invocations
                .borrow()
                .iter()
                .any(|call| call.starts_with("-C "))
        );
    }
}

#[test]
fn unsafe_changed_path_components_are_refused_before_rebase() {
    for changed in [
        "../outside\0",
        "/absolute\0",
        "dir//empty\0",
        "a\\..\\b\0",
        "dir\\link\0",
        "dir/D:foo\0",
        "dir/CON.txt\0",
        "dir/name. \0",
        "dir/name.\0",
    ] {
        let git = Script::new("1: a = 1: b same", true);
        set(
            &git,
            "diff --ignore-submodules=none -z --name-only oldhead",
            changed,
        );
        let error = super::super::run(&gh(), &link(), Some("parent"), &git)
            .expect_err("unsafe changed path");
        assert!(
            error
                .to_string()
                .contains("invalid path changed by the target branch"),
            "{error}"
        );
        assert!(
            !git.calls
                .borrow()
                .iter()
                .any(|call| is_command(call, "rebase"))
        );
    }
}

fn set(git: &Script, prefix: &str, text: &str) {
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call.starts_with(prefix))
        .expect("scripted reply")
        .1
        .text = text.into();
}
