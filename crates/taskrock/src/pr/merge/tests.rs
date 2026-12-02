//! Tests of `pr merge` against a scripted `gh`.

use serde_json::Value;

use super::{Done, execute};
use crate::error::Error;
use crate::gh::FakeGh;

mod fence;
mod land;
mod retarget;
mod scene;
mod stop;

use scene::{HEAD, Kind, OLD, Scene, advisory, link, required};

pub(super) fn writes(gh: &FakeGh) -> Vec<String> {
    gh.calls()
        .into_iter()
        .filter_map(|(args, input)| {
            let input = input?;
            if args.contains(" -X ") {
                let mut words = args.split_whitespace().skip(2);
                Some(format!("{} {} {input}", words.next()?, words.next()?))
            } else if input.contains("mutation") {
                let input: Value = serde_json::from_str(&input).ok()?;
                Some(format!("graphql {}", input["variables"]))
            } else {
                None
            }
        })
        .collect()
}

pub(super) fn run(gh: &FakeGh) -> Result<Done, Error> {
    execute(gh, &link())
}
