use super::{Git, Output};

pub(super) fn fetch_args(branch_ref: &str) -> [&str; 5] {
    [
        "-c",
        "core.hooksPath=/dev/null",
        "fetch",
        "origin",
        branch_ref,
    ]
}

pub(super) fn push_args<'a>(lease: &'a str, refspec: &'a str) -> [&'a str; 8] {
    [
        "-c",
        "core.hooksPath=/dev/null",
        "push",
        "--no-follow-tags",
        "--recurse-submodules=no",
        lease,
        "origin",
        refspec,
    ]
}

pub(super) fn reset_args(old: &str) -> [&str; 6] {
    [
        "-c",
        "core.hooksPath=/dev/null",
        "reset",
        "--hard",
        "--no-recurse-submodules",
        old,
    ]
}

pub(super) fn run(git: &dyn Git, default: &str, parent: &str) -> Result<Output, String> {
    git.run(&[
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "submodule.recurse=false",
        "-c",
        "merge.directoryRenames=false",
        "rebase",
        "--no-update-refs",
        "--onto",
        default,
        parent,
    ])
}

pub(super) fn abort(git: &dyn Git) -> Result<Output, String> {
    git.run(&[
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "submodule.recurse=false",
        "rebase",
        "--abort",
    ])
}
