use super::support::{PARENT, Script, gh, link};

#[test]
fn origin_main_tag_cannot_shadow_the_remote_tracking_ref() {
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some(PARENT), &git).expect("restack");
    let calls = git.calls.borrow();
    let main_calls: Vec<_> = calls
        .iter()
        .filter(|call| call.starts_with("private:") && call.contains("main"))
        .collect();
    assert_ne!(main_calls.len(), 0);
    assert!(main_calls.iter().all(|call| {
        call.contains("refs/remotes/origin/main")
            && !call.split_whitespace().any(|arg| arg == "origin/main")
    }));
}
