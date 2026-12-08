use std::{fs, path::Path};

use crate::{gh::FakeGh, scratch::Scratch};

use super::super::Git;
use super::real_git::{Repo, git};
use super::real_git_paths::NoNetworkGit;
use super::support::link;

#[test]
fn directory_rename_does_not_overwrite_ignored_destination() {
    let folder = Scratch::new("restack-directory-rename").expect("scratch folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    init(&path);
    fs::create_dir_all(path.join("old")).expect("old directory");
    fs::create_dir_all(path.join("new")).expect("new directory");
    fs::write(path.join("old/a"), "a").expect("old file");
    fs::write(path.join("new/existing"), "existing").expect("new file");
    fs::write(path.join(".gitignore"), "new/newfile\n").expect("ignore rule");
    assert!(git(&path, &["add", "old/a", "new/existing", ".gitignore"]));
    assert!(git(&path, &["commit", "-qm", "base"]));
    let base = rev(&repo, "HEAD");

    assert!(git(&path, &["checkout", "-qb", "target", &base]));
    assert!(git(&path, &["mv", "old/a", "new/a"]));
    assert!(git(&path, &["commit", "-qm", "move directory"]));
    let target = rev(&repo, "HEAD");
    assert!(git(
        &path,
        &["update-ref", "refs/remotes/origin/main", &target]
    ));

    assert!(git(&path, &["checkout", "-qb", "feat/child", &base]));
    fs::write(path.join("old/newfile"), "PR content").expect("PR file");
    fs::write(path.join("old/a"), "PR edit").expect("conflicting PR edit");
    assert!(git(&path, &["add", "old/newfile", "old/a"]));
    assert!(git(&path, &["commit", "-qm", "add file"]));
    let old = rev(&repo, "HEAD");
    assert!(git(
        &path,
        &["remote", "add", "origin", "https://github.com/o/r"]
    ));
    fs::create_dir_all(path.join("new")).expect("new directory");
    fs::write(path.join("new/newfile"), "operator data").expect("ignored file");

    let response = include_str!("../../../../fixtures/pull-restack-open.json")
        .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{old}\""));
    let gh = FakeGh::new().ok("pulls/5", &response);
    let git = NoNetworkGit::new(repo);
    let _result = super::super::run(&gh, &link(), Some(&base), &git);

    assert_eq!(
        fs::read_to_string(path.join("new/newfile")).expect("ignored file remains"),
        "operator data"
    );
}

fn init(path: &Path) {
    assert!(git(path, &["init", "-q"]));
    assert!(git(path, &["config", "user.email", "test@example.com"]));
    assert!(git(path, &["config", "user.name", "Test"]));
}

fn rev(repo: &Repo, name: &str) -> String {
    repo.run(&["rev-parse", name])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}
