#![cfg(unix)]

use std::{
    ffi::OsString,
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

use crate::{gh::FakeGh, scratch::Scratch};

use super::super::{Git, Output, ProgramValue, RealGit};
use super::real_git::{Repo, git, isolated};
use super::support::link;

#[test]
fn rebase_does_not_run_hooks_from_the_pr_branch() {
    let (_folder, bare_folder, _repo, path, bare_origin, base, old) = setup_hook_repo();
    clear_marker(&path);
    assert!(
        isolated()
            .args(["-c", "core.hooksPath=/dev/null", "-C"])
            .arg(&path)
            .args([
                "push",
                bare_origin.to_str().expect("bare path"),
                "HEAD:refs/heads/feat/child"
            ])
            .status()
            .is_ok_and(|status| status.success())
    );
    clear_marker(&path);
    let response = include_str!("../../../../fixtures/pull-restack-open.json")
        .replace("\"sha\":\"oldhead\"", &format!("\"sha\":\"{old}\""));
    let gh = FakeGh::new().ok("pulls/5", &response);
    // The operator keeps hooks in the PR tree through global config, by absolute path.
    let global = bare_folder.path().join("gitconfig");
    fs::write(
        &global,
        format!(
            "[core]\n\thooksPath = {}\n",
            path.join(".githooks").display()
        ),
    )
    .expect("global config");
    let git = HookGit::new(path.clone(), bare_origin, &global);

    let result = super::super::run(&gh, &link(), Some(&base), &git);
    assert!(result.is_ok(), "{result:?}");

    assert_eq!(
        fs::read_to_string(path.join("ignored-data")).expect("ignored file remains"),
        "local data"
    );
    assert!(!path.join("marker").exists(), "PR hook ran");
}

fn setup_hook_repo() -> (
    Scratch,
    Scratch,
    Repo,
    std::path::PathBuf,
    std::path::PathBuf,
    String,
    String,
) {
    let folder = Scratch::new("restack-hooks").expect("scratch folder");
    let bare_folder = Scratch::new("restack-hooks-origin").expect("bare origin folder");
    let path = folder.path().to_path_buf();
    let repo = Repo(path.clone());
    let bare_origin = bare_folder.path().join("origin.git");
    init(&path);
    assert!(
        isolated()
            .args(["init", "--bare", "-q"])
            .arg(&bare_origin)
            .status()
            .is_ok_and(|s| s.success())
    );
    create_hook_base(&path);
    let parent = rev(&repo, "HEAD");
    create_target(&path, &repo, &parent);
    create_pr_branch(&path, &parent);
    assert!(git(
        &path,
        &["remote", "add", "origin", "https://github.com/o/r"]
    ));
    fs::write(path.join("ignored-data"), "local data").expect("ignored file");
    let old = rev(&repo, "HEAD");
    (folder, bare_folder, repo, path, bare_origin, parent, old)
}

fn clear_marker(path: &Path) {
    let marker = path.join("marker");
    if marker.exists() {
        fs::remove_file(marker).expect("clear hook marker");
    }
}

fn create_hook_base(path: &Path) {
    fs::create_dir_all(path.join(".githooks")).expect("hooks directory");
    fs::write(path.join(".githooks/post-rewrite"), "#!/bin/sh\nexit 0\n").expect("base hook");
    executable(&path.join(".githooks/post-rewrite"));
    fs::write(path.join(".gitignore"), "ignored-data\nmarker\n").expect("ignore rules");
    fs::write(path.join("tracked"), "base").expect("tracked file");
    assert!(git(path, &["add", ".githooks", ".gitignore", "tracked"]));
    assert!(git(path, &["commit", "-qm", "base"]));
}

fn create_target(path: &Path, repo: &Repo, base: &str) {
    assert!(git(path, &["checkout", "-qb", "target", base]));
    fs::write(path.join("target"), "target").expect("target file");
    assert!(git(path, &["add", "target"]));
    assert!(git(path, &["commit", "-qm", "target"]));
    let target = rev(repo, "HEAD");
    assert!(git(
        path,
        &["update-ref", "refs/remotes/origin/main", &target]
    ));
}

fn create_pr_branch(path: &Path, base: &str) {
    assert!(git(path, &["checkout", "-qb", "feat/child", base]));
    create_pr_hooks(path);
    fs::write(path.join("tracked"), "child").expect("child change");
    assert!(git(path, &["add", ".githooks", "tracked"]));
    assert!(git(path, &["commit", "-qm", "child"]));
}

fn create_pr_hooks(path: &Path) {
    // Absolute: a network command runs from an empty directory, not from the work tree.
    let marker = path.join("marker").display().to_string();
    fs::write(
        path.join(".githooks/post-rewrite"),
        format!("#!/bin/sh\nrm -f ignored-data\nprintf ran > '{marker}'\n"),
    )
    .expect("PR hook");
    executable(&path.join(".githooks/post-rewrite"));
    fs::write(
        path.join(".githooks/pre-push"),
        format!("#!/bin/sh\nprintf pre-push >> '{marker}'\n"),
    )
    .expect("PR pre-push hook");
    executable(&path.join(".githooks/pre-push"));
    fs::write(
        path.join(".githooks/reference-transaction"),
        format!(
            "#!/bin/sh\n# The local bare origin reads the same operator config; only the sender counts.\n[ -d objects ] && exit 0\nprintf reference-transaction >> '{marker}'\n"
        ),
    )
    .expect("PR reference transaction hook");
    executable(&path.join(".githooks/reference-transaction"));
}

/// The production spawner with the operator's global config, a fetch that does nothing, and
/// `origin` served by a local bare repository.
struct HookGit {
    real: RealGit,
    root: PathBuf,
    bare_origin: PathBuf,
}

impl HookGit {
    fn new(root: PathBuf, bare_origin: PathBuf, global: &Path) -> Self {
        let env = vec![
            ("PATH".into(), std::env::var_os("PATH").unwrap_or_default()),
            ("HOME".into(), root.clone().into()),
            ("GIT_CONFIG_GLOBAL".into(), global.into()),
        ];
        Self {
            real: RealGit::with_env(env, Some(root.clone())),
            root,
            bare_origin,
        }
    }

    fn rooted(&self, args: &[OsString]) -> Vec<OsString> {
        let mut rooted = vec![OsString::from("-C"), self.root.clone().into_os_string()];
        rooted.extend_from_slice(args);
        rooted
    }
}

impl Git for HookGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        let args: Vec<_> = args.iter().map(OsString::from).collect();
        self.run_os(&args)
    }

    fn run_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.real.run_os(&self.rooted(args))
    }

    fn run_os_bytes(&self, args: &[OsString]) -> Result<(bool, Vec<u8>), String> {
        self.real.run_os_bytes(&self.rooted(args))
    }

    fn operator_os(&self, args: &[OsString]) -> Result<Output, String> {
        self.real.operator_os(&self.rooted(args))
    }

    fn check_network(&self, root: &Path) -> Result<(), String> {
        self.real.check_network(root)
    }

    fn work_tree(&self) -> Option<PathBuf> {
        self.real.work_tree()
    }

    fn check_program(&self, value: &str, how: ProgramValue) -> Result<(), String> {
        self.real.check_program(value, how)
    }

    fn network_os(&self, git_dir: &Path, args: &[OsString]) -> Result<Output, String> {
        if args.iter().any(|arg| arg == "fetch") {
            return Ok(Output {
                success: true,
                text: String::new(),
            });
        }
        let args: Vec<_> = args
            .iter()
            .map(|arg| {
                if arg == "origin" {
                    self.bare_origin.clone().into_os_string()
                } else {
                    arg.clone()
                }
            })
            .collect();
        self.real.network_os(git_dir, &args)
    }
}

fn init(path: &Path) {
    assert!(git(path, &["init", "-q"]));
    assert!(git(path, &["config", "user.email", "test@example.com"]));
    assert!(git(path, &["config", "user.name", "Test"]));
}

fn executable(path: &Path) {
    let mut permissions = fs::metadata(path).expect("hook metadata").permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(path, permissions).expect("executable hook");
}

fn rev(repo: &Repo, name: &str) -> String {
    repo.run(&["rev-parse", name])
        .expect("revision")
        .text
        .trim()
        .to_owned()
}
