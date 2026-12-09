use super::support::{PARENT, Script, gh, link};

#[test]
fn push_disables_submodule_recursion_and_keeps_lease_and_no_follow_tags() {
    let git = Script::new("1: a = 1: b same", true);
    super::super::run(&gh(), &link(), Some(PARENT), &git).expect("restack");

    let calls = git.calls.borrow();
    let push = calls
        .iter()
        .find(|call| call.starts_with("network: push "))
        .expect("push command");
    assert!(push.contains(" --recurse-submodules=no "), "{push}");
    assert!(push.contains(" --no-follow-tags "), "{push}");
    assert!(
        push.contains(
            " --force-with-lease=refs/heads/feat/child:2222222222222222222222222222222222222222 "
        ),
        "{push}"
    );
}
