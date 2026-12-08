use super::{Git, Output};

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
