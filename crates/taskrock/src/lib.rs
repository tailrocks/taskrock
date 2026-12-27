//! taskrock: plan and run agent work on GitHub Issues and Projects.

pub mod apply;
mod check;
pub mod claim;
pub mod cli;
pub mod config;
pub mod draft;
pub mod edit;
pub mod error;
pub mod fields;
pub mod format;
pub mod gh;
pub mod github;
pub mod handoff;
pub mod link;
pub mod plan;
pub mod pr;
pub mod projects;
pub mod ready;
mod roadmap;
pub mod scratch;
pub mod setup;
pub mod stack;
pub mod template;

use crate::gh::Gh;

/// Run the command line of taskrock.
///
/// # Errors
///
/// Returns the error of the command that runs.
pub fn run(cli: &cli::Cli, gh: &dyn Gh) -> Result<u8, error::Error> {
    match &cli.command {
        cli::Command::Check {
            path,
            json,
            coverage,
            config,
        } => check::run(path, *json, *coverage, config.as_deref()),
        cli::Command::Roadmap { path } => roadmap::run(path),
        cli::Command::Apply { draft, dry_run } => {
            let options = apply::Options {
                dry_run: *dry_run,
                pause: std::time::Duration::from_secs(1),
                poll: std::time::Duration::from_secs(5),
            };
            let text = apply::run(gh, draft, &options)?;
            println!("{text}");
            Ok(0)
        }
        cli::Command::Ready {
            link,
            json,
            stacked,
        } => {
            let text = ready::run(gh, link, *json, *stacked)?;
            println!("{text}");
            Ok(0)
        }
        cli::Command::Claim { link, stacked } => {
            let text = if *stacked {
                claim::claim_stacked(gh, link)?
            } else {
                claim::claim(gh, link)?
            };
            println!("{text}");
            Ok(0)
        }
        cli::Command::Release { link, note } => {
            if let Some(note) = note {
                println!("{}", handoff::post(gh, link, note)?);
            }
            println!("{}", claim::release(gh, link)?);
            Ok(0)
        }
        cli::Command::Setup {
            owner,
            file,
            dry_run,
            yes,
        } => {
            let options = setup::Options {
                owner: owner.clone(),
                file: file.clone(),
                dry_run: *dry_run,
                yes: *yes,
            };
            println!("{}", setup::run(gh, &options)?);
            Ok(0)
        }
        cli::Command::Template {
            kind,
            owner,
            config,
        } => {
            println!(
                "{}",
                template::run(gh, kind, owner.as_deref(), config.as_deref())?
            );
            Ok(0)
        }
        cli::Command::Edit { link, file, replan } => {
            println!("{}", edit::run(gh, link, file, *replan)?);
            Ok(0)
        }
        cli::Command::Pr { command } => pr::run(gh, command),
    }
}
