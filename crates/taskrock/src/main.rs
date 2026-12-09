//! The taskrock command line.

use clap::Parser as _;
use taskrock::cli::Cli;
use taskrock::gh::RealGh;

fn main() -> std::process::ExitCode {
    let cli = Cli::parse();
    let gh = if cli.needs_sealed_environment() {
        RealGh::default().sealed()
    } else {
        RealGh::default()
    };
    match taskrock::run(&cli, &gh) {
        Ok(code) => std::process::ExitCode::from(code),
        Err(error) => {
            eprintln!("error: {error}");
            std::process::ExitCode::from(error.exit_code())
        }
    }
}
