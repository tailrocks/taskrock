//! The arguments of the commands that move commits: fetch, rebase and push.

/// Fetch the default branch and the pull request head into the private repository.
pub(super) fn fetch_args(url: &str, default: &str, head: &str) -> Vec<String> {
    let branch = |name: &str| format!("+refs/heads/{name}:refs/remotes/origin/{name}");
    fetch(url, [branch(default), branch(head)])
}

/// Fetch the head that the merged pull request `number` had into the private repository.
pub(super) fn fetch_pull_args(url: &str, number: u64) -> Vec<String> {
    fetch(
        url,
        [format!("+refs/pull/{number}/head:refs/pull/{number}/head")],
    )
}

fn fetch(url: &str, refspecs: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut args: Vec<String> = [
        "fetch",
        "--no-tags",
        "--no-write-fetch-head",
        "--recurse-submodules=no",
        url,
    ]
    .map(str::to_owned)
    .to_vec();
    args.extend(refspecs);
    args
}

/// Replay `parent..HEAD` onto `default`. Directory renames are off for every private command
/// (see `command`): they move a file the pull request added, which keeps the patch but changes
/// where it lands.
pub(super) fn rebase_args<'a>(default: &'a str, parent: &'a str) -> [&'a str; 6] {
    [
        "rebase",
        "--no-update-refs",
        "--onto",
        default,
        "--end-of-options",
        parent,
    ]
}

/// Push `new` to `branch` at `url`, only if the branch still points at `old`.
pub(super) fn push_args(url: &str, branch: &str, old: &str, new: &str) -> Vec<String> {
    vec![
        "push".to_owned(),
        "--no-follow-tags".to_owned(),
        "--recurse-submodules=no".to_owned(),
        format!("--force-with-lease=refs/heads/{branch}:{old}"),
        url.to_owned(),
        format!("{new}:refs/heads/{branch}"),
    ]
}
