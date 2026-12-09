//! The token and its header, moved from `git.rs` (round 8, decision 6: tests live in
//! `tests/`).

use super::super::git::{Token, base64};
use super::support::is_command;

#[test]
fn base64_matches_the_standard_alphabet_and_padding() {
    assert_eq!(base64(""), "");
    assert_eq!(base64("f"), "Zg==");
    assert_eq!(base64("fo"), "Zm8=");
    assert_eq!(base64("foo"), "Zm9v");
    assert_eq!(
        base64("x-access-token:gho_restack0test0token"),
        "eC1hY2Nlc3MtdG9rZW46Z2hvX3Jlc3RhY2swdGVzdDB0b2tlbg=="
    );
}

#[test]
fn a_token_is_one_word() {
    assert!(Token::parse("gho_abc\n").is_ok());
    for bad in ["", "\n", "a b", "a\nb", "a-b", "tok\n\n"] {
        assert!(Token::parse(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn recognizes_commands_after_their_place_and_config_pairs() {
    assert!(is_command("private: -c a=b rebase", "rebase"));
    assert!(is_command("network: push x", "push"));
    assert!(is_command("private: -c a=b -c c=d checkout", "checkout"));
    assert!(!is_command("private: rebase", "push"));
}
