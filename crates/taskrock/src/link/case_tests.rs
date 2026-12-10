use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

use super::IssueLink;

#[test]
fn issue_owner_and_repo_comparison_and_hash_are_ascii_case_insensitive() {
    let lower = IssueLink {
        owner: "chainargos".into(),
        repo: "platform".into(),
        number: 12,
    };
    let canonical = IssueLink {
        owner: "ChainArgos".into(),
        repo: "Platform".into(),
        number: 12,
    };
    assert_eq!(lower, canonical);
    assert_eq!(hash(&lower), hash(&canonical));
    assert_ne!(
        lower,
        IssueLink {
            number: 13,
            ..canonical.clone()
        }
    );
    assert_eq!(
        canonical.url(),
        "https://github.com/ChainArgos/Platform/issues/12"
    );
}

fn hash(link: &IssueLink) -> u64 {
    let mut hasher = DefaultHasher::new();
    link.hash(&mut hasher);
    hasher.finish()
}
