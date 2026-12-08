use std::{cell::RefCell, fs, path::PathBuf};

use crate::scratch::Scratch;

use super::super::{Git, Output};

#[test]
fn conflict_side_destination_is_derived_from_changed_paths() {
    let mut changed = b"dir\0dir/file\0".to_vec();

    super::append_conflict_destinations(&mut changed);

    assert!(
        changed
            .split(|byte| *byte == 0)
            .any(|path| path == b"dir~HEAD")
    );
}

struct FakeGit {
    root: PathBuf,
    calls: RefCell<Vec<String>>,
}

impl Git for FakeGit {
    fn run(&self, args: &[&str]) -> Result<Output, String> {
        self.calls.borrow_mut().push(args.join(" "));
        let text = match args {
            ["rev-parse", "--show-toplevel"] => format!("{}\n", self.root.display()),
            ["config", "--bool", "--get", "core.fileMode"] => "false\n".to_owned(),
            _ => return Err(args.join(" ")),
        };
        Ok(Output {
            success: true,
            text,
        })
    }
}

#[cfg(unix)]
#[test]
fn filemode_false_still_refuses_symlink_tree_mode_on_regular_file() {
    let scratch = Scratch::new("restack-hidden-symlink-mode").expect("scratch");
    let path = scratch.path().join("entry");
    fs::write(&path, "target").expect("regular file");
    let git = FakeGit {
        root: scratch.path().to_path_buf(),
        calls: RefCell::new(Vec::new()),
    };

    assert!(
        super::local_mode_differs(&git, path.file_name().expect("name"), b"120000 oid\0")
            .expect("mode check")
    );
}

#[cfg(unix)]
#[test]
fn filemode_false_exempts_executable_bit_only_difference() {
    use std::os::unix::fs::PermissionsExt;

    let scratch = Scratch::new("restack-hidden-executable-mode").expect("scratch");
    let path = scratch.path().join("entry");
    fs::write(&path, "content").expect("regular file");
    let mut permissions = fs::metadata(&path).expect("metadata").permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&path, permissions).expect("executable mode");
    let git = FakeGit {
        root: scratch.path().to_path_buf(),
        calls: RefCell::new(Vec::new()),
    };

    assert!(
        !super::local_mode_differs(&git, path.file_name().expect("name"), b"100644 oid\0")
            .expect("mode check")
    );
}
