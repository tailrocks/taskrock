use std::fs;

use crate::scratch::Scratch;

use super::support::{Script, gh, link};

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
        "diff -z --name-only oldhead refs/remotes/origin/main",
        "cache/item\0",
    );
    let error =
        super::super::run(&gh(), &link(), Some("parent"), &git).expect_err("root collision");
    assert!(
        error.to_string().contains("ignored files collide"),
        "{error}"
    );
    let rooted_listing = format!("-C {} ls-files -z --others", root.display());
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
            .any(|call| call.starts_with("rebase "))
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

fn set(git: &Script, prefix: &str, text: &str) {
    git.replies
        .borrow_mut()
        .iter_mut()
        .find(|(call, _)| call.starts_with(prefix))
        .expect("scripted reply")
        .1
        .text = text.into();
}
