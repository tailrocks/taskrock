use serde::de::DeserializeOwned;

use super::model::{Findings, Item, ItemHead, Plan, PlanHead, Source, error};
use super::schema;
use crate::draft::parse::front_matter;

pub(super) fn plan(file: &str, text: &str, out: &mut Findings) -> Option<Plan> {
    let (head, body, _) = parse::<PlanHead>(file, text, out)?;
    Some(Plan {
        head,
        body: body.to_owned(),
    })
}

pub(super) fn item(file: &str, text: &str, out: &mut Findings) -> Option<Item> {
    let (head, body, front) = parse::<ItemHead>(file, text, out)?;
    let source = Source::new(file, line_at(front, head.key.span().start) + 1);
    engine_table(&head.engines, &source, out);
    let body_line = text.lines().count() - body.lines().count() + 1;
    let schemas = schema::read(body, file, body_line, out);
    Some(Item {
        head,
        source,
        body: body.to_owned(),
        schemas,
    })
}

fn engine_table(table: &toml::Table, source: &Source, out: &mut Findings) {
    for (key, value) in table {
        if matches!(
            key.as_str(),
            "blocked_by"
                | "deadline"
                | "moves"
                | "seen"
                | "hold"
                | "started_at"
                | "wave"
                | "milestone"
                | "tracks"
        ) {
            error(
                out,
                &source.file,
                source.line,
                "engine-field",
                format_args!("{key} belongs in item front matter, outside engines"),
            );
        }
        engine_fields(value, source, out);
    }
}

fn engine_fields(value: &toml::Value, source: &Source, out: &mut Findings) {
    match value {
        toml::Value::Table(table) => engine_table(table, source, out),
        toml::Value::Array(array) => {
            for entry in array {
                engine_fields(entry, source, out);
            }
        }
        _ => {}
    }
}

fn parse<'a, T: DeserializeOwned>(
    file: &str,
    text: &'a str,
    out: &mut Findings,
) -> Option<(T, &'a str, &'a str)> {
    let (front, raw_body) = match front_matter(text) {
        Ok(parts) => parts,
        Err(message) => {
            error(out, file, 1, "front-matter", message);
            return None;
        }
    };
    let body = raw_body.trim_start_matches(['\r', '\n']);
    match toml::from_str(front) {
        Ok(head) => Some((head, body, front)),
        Err(problem) => {
            let line = problem.span().map_or(1, |span| line_at(front, span.start)) + 1;
            error(out, file, line, "front-matter", problem.message());
            None
        }
    }
}

pub(super) fn line_at(text: &str, offset: usize) -> usize {
    1 + text
        .as_bytes()
        .iter()
        .take(offset)
        .filter(|&&byte| byte == b'\n')
        .count()
}
