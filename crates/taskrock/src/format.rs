//! The sections of an issue body, checked against a format of the config.

#[cfg(test)]
mod fence_tests;
mod html;
#[cfg(test)]
mod html_tests;
#[cfg(test)]
mod tests;

use std::ops::Range;

use pulldown_cmark::{Event, OffsetIter, Options, Parser, Tag};

/// The text of section `name`, trimmed, or None when the heading is missing.
///
/// A section is the lines after a line whose trimmed text is `## <name>`, up
/// to the next line that starts with `## `. A line in a code block or in raw
/// HTML never starts or ends a section.
#[must_use]
pub fn section(body: &str, name: &str) -> Option<String> {
    let heading = format!("## {name}");
    let hidden = Hidden::read(body);
    let mut found = false;
    let mut lines: Vec<&str> = Vec::new();
    let mut end = 0;
    for full in body.split_inclusive('\n') {
        end += full.len();
        let line = full.trim_end_matches(['\r', '\n']);
        // Where the text of the line starts, after its indentation.
        let shown = !hidden.contains(end - full.trim_start().len());
        if found {
            if shown && line.starts_with("## ") {
                break;
            }
            lines.push(line);
        } else if shown && line.trim() == heading {
            found = true;
        }
    }
    found.then(|| lines.join("\n").trim().to_owned())
}

/// One message per broken rule of `format` on `body`, using `sections` as the
/// wanted list.
#[must_use]
pub fn problems(body: &str, sections: &[String], checklist: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for name in sections {
        match section(body, name) {
            None => out.push(format!("the section ## {name} is missing")),
            Some(text) if text.is_empty() => out.push(format!(
                "the section ## {name} is empty. Write None. and the reason"
            )),
            Some(_) => {}
        }
    }
    for name in checklist {
        if let Some(text) = section(body, name) {
            out.extend(box_problems(name, &text));
        }
    }
    out
}

fn box_problems(name: &str, text: &str) -> Vec<String> {
    let boxes: Vec<&str> = text.lines().map(str::trim).filter(|l| is_box(l)).collect();
    if boxes.is_empty() {
        return vec![format!("## {name} has no checkbox")];
    }
    let mut out = Vec::new();
    for (index, line) in boxes.iter().enumerate() {
        let number = index + 1;
        match end_of_first_span(line) {
            None => out.push(format!(
                "## {name}: box {number} has no command in backticks"
            )),
            Some(end) if !has_result(&line[end..]) => out.push(format!(
                "## {name}: box {number} has no result after the command"
            )),
            Some(_) => {}
        }
    }
    out
}

fn is_box(line: &str) -> bool {
    line.starts_with("- [ ]") || line.starts_with("- [x]")
}

/// The byte index just after the first code span of `line`, if it has one.
fn end_of_first_span(line: &str) -> Option<usize> {
    let mut ticks = line.match_indices('`').map(|(index, _)| index);
    ticks.next()?;
    ticks.next().map(|index| index + 1)
}

/// True when `text` has a letter or a digit outside any code span.
fn has_result(text: &str) -> bool {
    outside_code(text).any(char::is_alphanumeric)
}

/// The characters of `text` that are not inside a code span, with a space
/// where a span was. An unpaired backtick opens no span.
fn outside_code(text: &str) -> impl Iterator<Item = char> + '_ {
    let ticks: Vec<usize> = text.match_indices('`').map(|(index, _)| index).collect();
    let paired = ticks.len() - ticks.len() % 2;
    text.char_indices().filter_map(move |(index, ch)| {
        let inside = ticks[..paired]
            .chunks(2)
            .any(|pair| index >= pair[0] && index <= pair[1]);
        (!inside).then_some(ch)
    })
}

/// The byte ranges of a body that `CommonMark` does not read as Markdown text:
/// code blocks, code spans, HTML blocks and inline HTML. They are in order and
/// do not overlap.
struct Hidden(Vec<Range<usize>>);

impl Hidden {
    fn read(body: &str) -> Self {
        let spaced = space_fence_tails(body);
        let ranges = parse(&spaced).filter_map(|(event, range)| {
            matches!(
                event,
                Event::Start(Tag::CodeBlock(_) | Tag::HtmlBlock)
                    | Event::Code(_)
                    | Event::InlineHtml(_)
            )
            .then_some(range)
        });
        Self(ranges.collect())
    }

    fn contains(&self, at: usize) -> bool {
        let next = self.0.partition_point(|range| range.end <= at);
        self.0.get(next).is_some_and(|range| range.start <= at)
    }
}

fn parse(body: &str) -> OffsetIter<'_> {
    // GitHub reads tables and footnotes, and both change where code is.
    let options = Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES;
    Parser::new_ext(body, options).into_offset_iter()
}

/// `body` with each tab after the last backtick or tilde of a line made a space,
/// at the same byte offsets. `CommonMark` lets spaces and tabs follow a closing
/// fence, but pulldown-cmark 0.13.6 allows only spaces. Its pull request 1150
/// fixes that and is in no release yet.
fn space_fence_tails(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    for line in body.split_inclusive('\n') {
        let text = line.trim_end_matches([' ', '\t', '\r', '\n']);
        if text.ends_with(['`', '~']) {
            out.push_str(text);
            out.push_str(&line[text.len()..].replace('\t', " "));
        } else {
            out.push_str(line);
        }
    }
    out
}

/// One message per bare issue number that GitHub would link: one outside code,
/// comments, tags and the content of `<pre>` and `<code>`.
#[must_use]
pub fn bare_numbers(body: &str) -> Vec<String> {
    let unlinked = html::Unlinked::read(body);
    body.match_indices('#')
        .filter(|(at, _)| !unlinked.contains(*at))
        .filter_map(|(at, _)| number_at(body, at))
        .map(|digits| format!("#{digits} is a bare issue number. Name the key instead"))
        .collect()
}

/// The digits of the bare issue number whose `#` is at byte `at` of `body`.
fn number_at(body: &str, at: usize) -> Option<&str> {
    let joined = body[..at].ends_with(|c: char| c.is_alphanumeric() || c == '&' || c == '/');
    let rest = &body[at + 1..];
    let length = rest.bytes().take_while(u8::is_ascii_digit).count();
    (!joined && length > 0).then(|| &rest[..length])
}
