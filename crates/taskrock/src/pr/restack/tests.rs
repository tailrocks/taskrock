use self::support::{PARENT, Script, gh, link};
use super::Output;
mod alternates;
mod bare_roots;
mod discovery;
mod dropped;
mod env_allowlist;
mod env_network;
mod forward_keys;
mod forward_rules;
mod git_floor;
mod git_unit;
mod guards;
mod hooks;
mod hostile_config;
mod hostile_spellings;
mod http_remote;
mod hub;
mod identity;
mod identity_layouts;
mod identity_related;
mod identity_roots;
mod identity_sources;
mod identity_trust;
mod ignored_settings;
mod ignored_twins;
mod inode;
mod layouts;
mod network_errors;
mod network_reads;
mod never_written;
mod onto_from;
mod onto_kind;
mod operator_allowlist;
mod operator_config;
mod operator_env;
mod operator_git;
mod operator_proxy;
mod operator_sealed;
mod path_guard;
mod pinned;
mod private_repo;
mod proof;
mod push_flags;
mod real_git;
mod refs;
mod remote_head;
mod resolver;
mod review;
mod roots;
mod roots_served;
mod state;
mod support;
mod token;
mod wrappers;

#[test]
fn differing_pair_pushes_nothing() {
    let git = Script::new("1: a ! 1: b changed", true);
    let error = super::run(&gh(), &link(), Some(PARENT), &git).expect_err("changed pair");
    assert!(error.to_string().contains("nothing was pushed"), "{error}");
    assert!(!git.ran("push"));
}

/// The refusal names the pairs, without the patch below them and without the control characters
/// a subject may carry.
#[test]
fn a_refusal_prints_the_range_diff_pairs() {
    let range = "1: a = 1: b same\n2: c ! 2: d \x1b[2Jred\n    @@ patch of the pair\n";
    let git = Script::new(range, true);
    let error = super::run(&gh(), &link(), Some(PARENT), &git).expect_err("changed pair");
    assert!(
        error
            .to_string()
            .ends_with("nothing was pushed\n1: a = 1: b same\n2: c ! 2: d ?[2Jred"),
        "{error:?}"
    );
}

#[test]
fn conflict_pushes_nothing() {
    let git = Script::new("", false);
    let error = super::run(&gh(), &link(), Some(PARENT), &git).expect_err("conflict");
    assert!(error.to_string().contains("rebase failed"), "{error}");
    assert!(!git.ran("push"));
}

#[test]
fn subject_containing_pair_marker_does_not_accept_changed_pair() {
    let git = Script::new("1: a ! 1: b subject = has equals", true);
    assert!(super::run(&gh(), &link(), Some(PARENT), &git).is_err());
    assert!(!git.ran("push"));
}

#[test]
fn unmatched_range_pair_never_pushes() {
    let git = Script::new("1: a < -: -------", true);
    let error = super::run(&gh(), &link(), Some(PARENT), &git).expect_err("unmatched pair");
    assert!(error.to_string().contains("range-diff"), "{error}");
    assert!(!git.ran("push"));
}

#[test]
fn equal_pairs_are_one_line_each() {
    let ok = |text: &str| Output {
        success: true,
        text: text.into(),
    };
    assert!(super::equal_pairs(&ok("1: a = 1: b same\n2: c = 2: d x\n")));
    assert!(!super::equal_pairs(&ok("")));
    assert!(!super::equal_pairs(&ok("1: a ! 1: b x\n")));
}
