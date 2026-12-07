use crate::claim::delete_branch;
use crate::gh::FakeGh;
use crate::link::IssueLink;

use super::super::delete_comment;

#[test]
fn failed_branch_and_comment_cleanup_each_run_once() {
    let issue = IssueLink {
        owner: "o".to_owned(),
        repo: "r".to_owned(),
        number: 7,
    };
    let gh = FakeGh::new()
        .fail("git/refs/heads", "gh: unknown owner type")
        .fail("issues/comments/44", "gh: unknown owner type");
    delete_branch(&gh, &issue);
    delete_comment(&gh, &issue, 44);
    let calls = gh.calls();
    assert_eq!(calls.len(), 2);
    assert!(calls[0].0.contains("git/refs/heads/feat/issue-7"));
    assert!(calls[1].0.contains("issues/comments/44"));
}
