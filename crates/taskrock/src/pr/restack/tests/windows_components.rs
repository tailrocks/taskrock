use super::support::{Script, gh, link};

#[test]
fn reserved_windows_names_refuse_before_rebase() {
    for name in [
        "con", "PRN", "prn.txt", "nul.txt", "Aux", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6",
        "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8",
        "LPT9",
    ] {
        let git = Script::new("1: a = 1: b same", true);
        git.replies
            .borrow_mut()
            .iter_mut()
            .find(|(call, _)| {
                call.starts_with("diff --ignore-submodules=none -z --name-only oldhead")
            })
            .expect("changed paths reply")
            .1
            .text = format!("dir/{name}\0");

        let error = super::super::run(&gh(), &link(), Some("parent"), &git)
            .expect_err("reserved component");
        assert!(
            error
                .to_string()
                .contains("invalid path changed by the target branch"),
            "{error}"
        );
        let calls = git.calls.borrow();
        assert!(calls.iter().any(|call| call
            == "diff --ignore-submodules=none -z --name-only oldhead refs/remotes/origin/main"));
        assert!(
            !calls
                .iter()
                .any(|call| call.starts_with("-c submodule.recurse=false rebase ")),
            "{name}"
        );
    }
}

#[test]
fn similar_non_reserved_windows_names_are_accepted() {
    for name in ["COM0", "COM10", "LPT", "console"] {
        let git = Script::new("1: a = 1: b same", true);
        git.replies
            .borrow_mut()
            .iter_mut()
            .find(|(call, _)| {
                call.starts_with("diff --ignore-submodules=none -z --name-only oldhead")
            })
            .expect("changed paths reply")
            .1
            .text = format!("dir/{name}\0");

        super::super::run(&gh(), &link(), Some("parent"), &git).expect("non-reserved component");
        assert!(
            git.calls
                .borrow()
                .iter()
                .any(|call| call.starts_with("-c submodule.recurse=false rebase ")),
            "{name}"
        );
    }
}
