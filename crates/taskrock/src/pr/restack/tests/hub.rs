//! GitHub as restack reads it: the pull request, a token, and the pull requests that
//! `commits/<sha>/pulls` lists for each commit.

use serde_json::json;

use crate::{
    error::Error,
    gh::{FakeGh, Gh},
};

/// A pull request that holds `commits`, merged into `base` or still open.
#[derive(Debug, Clone)]
pub(super) struct Listed {
    pub(super) number: u64,
    pub(super) repository: &'static str,
    pub(super) base: &'static str,
    pub(super) merged: bool,
    pub(super) commits: Vec<String>,
}

impl Listed {
    /// Pull request `number`, merged into `main`.
    pub(super) fn merged(number: u64, commits: &[&str]) -> Self {
        Self {
            number,
            repository: "o/r",
            base: "main",
            merged: true,
            commits: commits.iter().map(|&commit| commit.to_owned()).collect(),
        }
    }
}

pub(super) struct Hub {
    rest: FakeGh,
    listed: Vec<Listed>,
}

impl Hub {
    /// Pull request 5 at `head`, `auth token` printing `token`, and `listed`.
    pub(super) fn new(head: &str, token: &str, listed: &[Listed]) -> Self {
        let pull = include_str!("../../../../fixtures/pull-restack-open.json").replace(
            "\"sha\":\"2222222222222222222222222222222222222222\"",
            &format!("\"sha\":\"{head}\""),
        );
        Self {
            rest: FakeGh::new()
                .ok("pulls/5", &pull)
                .ok("auth token", &format!("{token}\n")),
            listed: listed.to_vec(),
        }
    }
}

impl Gh for Hub {
    fn run(&self, args: &[&str], input: Option<&str>) -> Result<String, Error> {
        let asked = args.iter().find_map(|arg| {
            arg.strip_prefix("repos/o/r/commits/")?
                .strip_suffix("/pulls?per_page=100")
        });
        let Some(commit) = asked else {
            return self.rest.run(args, input);
        };
        let rows: Vec<_> = self
            .listed
            .iter()
            .filter(|pull| pull.commits.iter().any(|have| have == commit))
            .map(|pull| {
                json!({
                    "number": pull.number,
                    "merged_at": pull.merged.then_some("2026-01-01T00:00:00Z"),
                    "base": {"ref": pull.base, "repo": {"full_name": pull.repository}},
                })
            })
            .collect();
        Ok(json!([rows]).to_string())
    }
}
