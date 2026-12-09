use super::{Git, Output};

pub(super) fn fetch_args(branch_ref: &str) -> [&str; 3] {
    ["fetch", "origin", branch_ref]
}

pub(super) fn push_args<'a>(lease: &'a str, refspec: &'a str) -> [&'a str; 6] {
    [
        "push",
        "--no-follow-tags",
        "--recurse-submodules=no",
        lease,
        "origin",
        refspec,
    ]
}

pub(super) fn reset_args(old: &str) -> [&str; 4] {
    ["reset", "--hard", "--no-recurse-submodules", old]
}

/// Replay onto `default`. `identity` is the operator's committer name and email, passed
/// as `-c` values because content commands read no operator config.
pub(super) fn run(
    git: &dyn Git,
    default: &str,
    parent: &str,
    identity: &[(&str, String)],
) -> Result<Output, String> {
    let mut args: Vec<String> = identity
        .iter()
        .flat_map(|(key, value)| ["-c".to_owned(), format!("{key}={value}")])
        .collect();
    args.extend(
        [
            "-c",
            "submodule.recurse=false",
            "-c",
            "merge.directoryRenames=false",
            "rebase",
            "--no-update-refs",
            "--onto",
            default,
            parent,
        ]
        .map(str::to_owned),
    );
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    git.run(&args)
}

/// The committer identity of the operator's own config, which wins over the repository's.
pub(super) fn identity(git: &dyn Git) -> Vec<(&'static str, String)> {
    ["user.name", "user.email"]
        .into_iter()
        .filter_map(|key| {
            let out = git
                .operator_os(&["config".into(), "--get".into(), key.into()])
                .ok()?;
            let value = out.text.trim().to_owned();
            (out.success && !value.is_empty()).then_some((key, value))
        })
        .collect()
}

pub(super) fn abort(git: &dyn Git) -> Result<Output, String> {
    git.run(&["-c", "submodule.recurse=false", "rebase", "--abort"])
}
