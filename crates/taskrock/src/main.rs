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
    let result = taskrock::run(&cli, &gh);
    // The sealed environment lives in a static, which is never dropped.
    taskrock::pr::restack::Sealed::clean_up_process();
    match result {
        Ok(code) => std::process::ExitCode::from(code),
        Err(error) => {
            eprintln!("error: {error}");
            std::process::ExitCode::from(error.exit_code())
        }
    }
}
