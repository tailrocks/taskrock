use std::collections::BTreeMap;
use std::ops::Range;

use pulldown_cmark::{CodeBlockKind, Event, HeadingLevel, Parser, Tag, TagEnd};
use serde::Serialize;

use super::files::portable_relative;
use super::model::{Findings, Source, error};
use super::parse::line_at;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Language {
    Sql,
    Graphql,
    Proto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Add,
    Remove,
    Change,
    Rename,
}

#[derive(Debug, Serialize)]
struct Side {
    name: String,
    text: String,
    base: Option<String>,
    provenance: &'static str,
    source: Source,
    end_line: usize,
}

#[derive(Debug, Serialize)]
struct Example {
    text: String,
    source: Source,
    end_line: usize,
}

#[derive(Debug, Serialize)]
pub(super) struct Change {
    id: String,
    language: Language,
    action: Action,
    before: Option<Side>,
    after: Option<Side>,
    request: Option<Example>,
    response: Option<Example>,
}

#[derive(Default)]
struct Parts {
    change: Option<Change>,
    request: Option<Example>,
    response: Option<Example>,
}

struct Fence<'a> {
    file: &'a str,
    line: usize,
    end_line: usize,
    text: &'a str,
}

pub(super) fn read(body: &str, file: &str, start_line: usize, out: &mut Findings) -> Vec<Change> {
    let mut heading = None;
    let mut section = false;
    let mut changes = BTreeMap::<&str, Parts>::new();
    for (event, range) in Parser::new(body).into_offset_iter() {
        match event {
            Event::Start(Tag::Heading { level, .. }) if level <= HeadingLevel::H2 => {
                heading = Some(String::new());
                section = false;
            }
            Event::Text(text) if heading.is_some() => {
                if let Some(heading) = &mut heading {
                    heading.push_str(&text);
                }
            }
            Event::End(TagEnd::Heading(level)) if level <= HeadingLevel::H2 => {
                let title = heading.take();
                section = level == HeadingLevel::H2 && title.as_deref() == Some("Schemas");
            }
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) => {
                if section {
                    read_fence(body, file, start_line, range, &mut changes, out);
                } else if schema_shape(&info) {
                    error(
                        out,
                        file,
                        start_line + line_at(body, range.start) - 1,
                        "schema-section",
                        "schema fences belong under ## Schemas",
                    );
                }
            }
            _ => {}
        }
    }
    changes
        .into_iter()
        .filter_map(|(id, parts)| finish(parts, file, id, out))
        .collect()
}

fn schema_shape(info: &str) -> bool {
    let words: Vec<&str> = info.split_ascii_whitespace().collect();
    match words.as_slice() {
        ["json", id, "request" | "response"] => valid_id(id),
        [_, id, action, side, name, ..] => {
            valid_id(id)
                && qualified(name)
                && (matches!(*action, "add" | "remove" | "change" | "rename")
                    || matches!(*side, "before" | "after"))
        }
        _ => false,
    }
}

fn read_fence<'a>(
    body: &'a str,
    file: &'a str,
    start_line: usize,
    range: Range<usize>,
    changes: &mut BTreeMap<&'a str, Parts>,
    out: &mut Findings,
) {
    let line = start_line + line_at(body, range.start) - 1;
    let Some(raw) = body.get(range) else { return };
    let Some((open, rest)) = raw.split_once('\n') else {
        error(
            out,
            file,
            line,
            "schema-fence",
            "schema fence is not closed",
        );
        return;
    };
    let open = open.trim_start();
    let Some(marker) = open.chars().next() else {
        return;
    };
    let width = open
        .chars()
        .take_while(|&character| character == marker)
        .count();
    let close = rest.split_inclusive('\n').next_back().unwrap_or_default();
    let closing = close.trim().chars();
    let closed = closing.clone().count() >= width
        && closing.into_iter().all(|character| character == marker);
    let Some(text) = rest.strip_suffix(close).filter(|_| closed) else {
        error(
            out,
            file,
            line,
            "schema-fence",
            "schema fence is not closed",
        );
        return;
    };
    let end_line = line + line_at(text, text.len());
    let fence = Fence {
        file,
        line,
        end_line,
        text,
    };
    let info = open.get(width..).unwrap_or_default();
    if let Err(message) = part(info, &fence, changes) {
        error(out, file, line, "schema-fence", message);
    }
}

fn part<'a>(
    info: &'a str,
    fence: &Fence<'a>,
    changes: &mut BTreeMap<&'a str, Parts>,
) -> Result<(), &'static str> {
    let words: Vec<&str> = info.split_ascii_whitespace().collect();
    match words.as_slice() {
        ["json", id, kind @ ("request" | "response")] if valid_id(id) => {
            let parts = changes.entry(id).or_default();
            let slot = if *kind == "request" {
                &mut parts.request
            } else {
                &mut parts.response
            };
            if slot.is_some() {
                return Err("repeated schema example");
            }
            *slot = Some(Example {
                text: fence.text.to_owned(),
                source: Source::new(fence.file, fence.line),
                end_line: fence.end_line,
            });
            Ok(())
        }
        [language, id, action, side, name, tail @ ..] if valid_id(id) && qualified(name) => {
            if fence.text.trim().is_empty() {
                return Err("schema side must contain nonempty text");
            }
            let language = match *language {
                "sql" => Language::Sql,
                "graphql" => Language::Graphql,
                "proto" => Language::Proto,
                _ => return Err("unsupported schema language"),
            };
            let action = match *action {
                "add" => Action::Add,
                "remove" => Action::Remove,
                "change" => Action::Change,
                "rename" => Action::Rename,
                _ => return Err("unsupported schema action"),
            };
            let base = match tail {
                [] => None,
                [value] => Some(
                    value
                        .strip_prefix("base=")
                        .filter(|value| valid_base(value))
                        .ok_or("invalid schema base reference")?,
                ),
                _ => return Err("unexpected schema fence attributes"),
            };
            let parts = changes.entry(id).or_default();
            put_side(
                parts,
                Change {
                    id: (*id).to_owned(),
                    language,
                    action,
                    before: None,
                    after: None,
                    request: None,
                    response: None,
                },
                side,
                Side {
                    name: (*name).to_owned(),
                    text: fence.text.to_owned(),
                    base: base.map(str::to_owned),
                    provenance: "declared",
                    source: Source::new(fence.file, fence.line),
                    end_line: fence.end_line,
                },
            )
        }
        _ => Err(
            "expected language change-id action side qualified-name or json change-id request/response",
        ),
    }
}

fn put_side(
    parts: &mut Parts,
    change: Change,
    direction: &str,
    side: Side,
) -> Result<(), &'static str> {
    let (language, action) = (change.language, change.action);
    let current = parts.change.get_or_insert(change);
    if current.language != language || current.action != action {
        return Err("contradictory language or action for this change ID");
    }
    let slot = match direction {
        "before" => &mut current.before,
        "after" => &mut current.after,
        _ => return Err("expected before or after for this schema side"),
    };
    if slot.is_some() {
        return Err("repeated schema side");
    }
    *slot = Some(side);
    Ok(())
}

fn finish(parts: Parts, file: &str, id: &str, out: &mut Findings) -> Option<Change> {
    let Some(mut change) = parts.change else {
        let line = parts
            .request
            .or(parts.response)
            .map_or(1, |example| example.source.line);
        error(
            out,
            file,
            line,
            "schema-pair",
            format_args!("{id} has examples without a schema change"),
        );
        return None;
    };
    let (before, after) = (change.before.as_ref(), change.after.as_ref());
    let valid = match (&change.action, before, after) {
        (Action::Add, None, Some(_)) | (Action::Remove, Some(_), None) => true,
        (Action::Change, Some(old), Some(new)) => old.name == new.name,
        (Action::Rename, Some(old), Some(new)) => old.name != new.name,
        _ => false,
    };
    if !valid {
        let line = before.or(after).map_or(1, |side| side.source.line);
        error(
            out,
            file,
            line,
            "schema-pair",
            format_args!("{id} has unmatched sides or incompatible names"),
        );
        return None;
    }
    change.request = parts.request;
    change.response = parts.response;
    Some(change)
}

fn qualified(name: &str) -> bool {
    name.contains('.')
        && name.split('.').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
        })
}

fn valid_id(id: &str) -> bool {
    crate::draft::parse::valid_name(id)
}

fn valid_base(value: &str) -> bool {
    let Some((repo, target)) = value.split_once('@') else {
        return false;
    };
    let Some((revision, location)) = target.split_once('/') else {
        return false;
    };
    let Some((path, line)) = location.rsplit_once('#') else {
        return false;
    };
    super::validate::repos::repository(repo).is_some()
        && !revision.is_empty()
        && portable_relative(path)
        && line.parse::<usize>().is_ok_and(|line| line > 0)
}
