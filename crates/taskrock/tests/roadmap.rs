//! Offline publishing and recovery through the installed command.

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

use taskrock::scratch::Scratch;

type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn plan() -> Result<Scratch> {
    let folder = Scratch::new("roadmap")?;
    folder.write(
        "PLAN.md",
        "+++\nversion = 1\nid = \"paper-fair\"\nzone = \"Asia/Bangkok\"\n+++\n\nPrint & fold.\n",
    )?;
    fs::create_dir(folder.path().join("items"))?;
    fs::write(
        folder.path().join("items/project.md"),
        "+++\nkey = \"P\"\ntype = \"Project\"\ntitle = \"Fold a sample\"\nstatus = \"planned\"\nconfidence = \"at-risk\"\n[engines.sample]\nissue = {id=\"internal-only-value\"}\n+++\n\n## Outcome\n</pre><script>bad()</script>\n\n## Done when\n- [ ] `make press` produces a proof.\n",
    )?;
    Ok(folder)
}

fn publish(path: &Path) -> std::io::Result<Output> {
    Command::new(env!("CARGO_BIN_EXE_taskrock"))
        .arg("roadmap")
        .arg(path)
        .output()
}

#[test]
fn publishes_escaped_report_without_a_runtime_or_external_assets() -> Result {
    let folder = plan()?;
    let path = folder.write("ROADMAP.html", "previous")?;
    let previous = folder.path().join("previous");
    fs::hard_link(&path, &previous)?;
    let output = publish(folder.path())?;
    assert!(output.status.success(), "{output:?}");
    let text = fs::read_to_string(path)?;
    assert_eq!(fs::read_to_string(previous)?, "previous");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let mode = fs::metadata(folder.path().join("ROADMAP.html"))?
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    assert!(text.starts_with("<!doctype html>"));
    assert!(text.contains("default-src 'none'"));
    assert!(text.contains("<!-- Report v2 SHA-256 "));
    assert!(text.contains("style-src 'sha256-"));
    assert!(text.contains("script-src 'sha256-"));
    assert!(text.contains("Fold a sample"));
    assert!(text.contains("&quot;schema_version&quot;: 2"));
    assert!(text.contains("&quot;evaluated_at_unix_seconds&quot;"));
    assert!(text.contains("&quot;evaluated_at_subsec_nanos&quot;"));
    assert!(!text.contains("internal-only-value"));
    assert!(!text.contains("&quot;schemas&quot;"));
    assert!(text.contains("Print &amp; fold."));
    assert!(text.contains("&lt;/pre&gt;&lt;script&gt;bad()&lt;/script&gt;"));
    assert!(!text.contains("__REPORT__"));
    assert!(!text.contains("__AT__"));
    assert!(!text.contains("<script src="));
    Ok(())
}

#[test]
fn invalid_refresh_preserves_the_entire_last_good_page() -> Result {
    let folder = plan()?;
    assert!(publish(folder.path())?.status.success());
    let path = folder.path().join("ROADMAP.html");
    let good = fs::read(&path)?;
    folder.write("PLAN.md", "missing front matter")?;
    let failed = publish(folder.path())?;
    assert_eq!(failed.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&failed.stderr).contains("PLAN.md"));
    assert_eq!(fs::read(path)?, good);
    Ok(())
}

#[test]
fn failed_rename_reports_destination_and_cleans_up() -> Result {
    let folder = plan()?;
    let path = folder.path().join("ROADMAP.html");
    fs::create_dir(&path)?;
    let output = publish(folder.path())?;
    assert_eq!(output.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&output.stderr).contains("ROADMAP.html"));
    assert!(path.is_dir());
    assert_eq!(fs::read_dir(folder.path())?.count(), 3);
    Ok(())
}
