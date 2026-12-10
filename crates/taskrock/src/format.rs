//! The sections of an issue body, checked against a format of the config.

#[cfg(test)]
mod fence_tests;
#[cfg(test)]
mod tests;

/// The text of section `name`, trimmed, or None when the heading is missing.
///
/// A section is the lines after a line whose trimmed text is `## <name>`, up
/// to the next line that starts with `## `. Lines inside fenced code blocks
/// never start or end a section.
#[must_use]
pub fn section(body: &str, name: &str) -> Option<String> {
    let heading = format!("## {name}");
    let mut blocks = Blocks::default();
    let mut found = false;
    let mut lines: Vec<&str> = Vec::new();
    for line in body.lines() {
        let in_fence = advance(line, &mut blocks);
        if found {
            if !in_fence && line.starts_with("## ") {
                break;
            }
            lines.push(line);
        } else if !in_fence && line.trim() == heading {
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

/// An open fenced code block.
#[derive(Clone, Copy)]
struct Fence {
    marker: u8,
    length: usize,
    /// Where the content of its list item starts, 0 outside a list.
    column: usize,
}

/// The paragraph that the last line left open.
#[derive(Clone, Copy, Default, PartialEq)]
enum Paragraph {
    #[default]
    None,
    /// A plain line continues it, and some blocks may not interrupt it.
    Open,
    /// It is in a block quote: a plain line continues it, and any block ends it.
    Quoted,
}

/// What carries from one line to the next.
#[derive(Default)]
struct Blocks {
    fence: Option<Fence>,
    /// The content columns of the open list items, outermost first.
    items: Vec<usize>,
    paragraph: Paragraph,
    /// The last line was a list marker alone.
    empty_item: bool,
}

/// Move `blocks` past `line`. True when the line is inside a block that an
/// earlier line opened, its closing line included.
fn advance(line: &str, blocks: &mut Blocks) -> bool {
    let blank = line.trim().is_empty();
    if let Some(open) = blocks.fence {
        // A line left of the list item of a fence ends the item, and the fence with it.
        if blank || indent(line).0 >= open.column {
            blocks.fence = (!closes(line, open)).then_some(open);
            return true;
        }
        blocks.fence = None;
    }
    if blank {
        // A blank line ends an item that has no content yet.
        if blocks.empty_item {
            blocks.items.pop();
        }
        blocks.paragraph = Paragraph::None;
        blocks.empty_item = false;
    } else {
        blocks.fence = opening(line, blocks);
    }
    false
}

/// The columns of the leading spaces and tabs of `line`, and the text after
/// them. A tab runs to the next multiple of 4.
fn indent(line: &str) -> (usize, &str) {
    let text = line.trim_start_matches([' ', '\t']);
    let columns = line[..line.len() - text.len()]
        .bytes()
        .fold(0, |column, byte| match byte {
            b'\t' => column + 4 - column % 4,
            _ => column + 1,
        });
    (columns, text)
}

/// True when `text` is a heading: one to six `#`, then a space, a tab or the end.
fn is_heading(text: &str) -> bool {
    let rest = text.trim_start_matches('#');
    (1..=6).contains(&(text.len() - rest.len()))
        && (rest.is_empty() || rest.starts_with([' ', '\t']))
}

/// The marker and length of the fence run that starts `text`, and what follows.
fn fence_run(text: &str) -> Option<(u8, usize, &str)> {
    let marker = *text.as_bytes().first()?;
    let length = text.bytes().take_while(|byte| *byte == marker).count();
    (matches!(marker, b'`' | b'~') && length >= 3).then(|| (marker, length, &text[length..]))
}

fn closes(line: &str, open: Fence) -> bool {
    let (indent, text) = indent(line);
    indent <= open.column + 3
        && fence_run(text).is_some_and(|(marker, length, rest)| {
            marker == open.marker
                && length >= open.length
                && rest.bytes().all(|byte| matches!(byte, b' ' | b'\t'))
        })
}

/// The fence that `line`, outside any block, opens. Updates the list items,
/// as a fence also follows their markers or sits on their continuation lines.
fn opening(line: &str, blocks: &mut Blocks) -> Option<Fence> {
    let (indent, text) = indent(line);
    let paragraph = std::mem::take(&mut blocks.paragraph);
    blocks.empty_item = false;
    let open_items = blocks.items.len();
    let starts_block = is_heading(text)
        || is_thematic_break(text)
        || text.starts_with('>')
        || fence_run(text).is_some()
        || list_item(text).is_some();
    if starts_block || paragraph == Paragraph::None {
        blocks.items.retain(|column| *column <= indent);
    }
    if indent > blocks.items.last().map_or(3, |column| column + 3) {
        blocks.paragraph = paragraph;
        return None;
    }
    // The line is in the container of the open paragraph, not left of it.
    let interrupting = paragraph == Paragraph::Open
        && blocks.items.len() == open_items
        && blocks.items.last().is_none_or(|column| *column <= indent);
    if is_thematic_break(text) || (interrupting && is_underline(text)) {
        return None;
    }
    let text = enter_items(indent, text, interrupting, blocks);
    let fence = fence_run(text)
        .filter(|(marker, _, info)| *marker != b'`' || !info.contains('`'))
        .map(|(marker, length, _)| Fence {
            marker,
            length,
            column: blocks.items.last().copied().unwrap_or(0),
        });
    let none = fence.is_some() || blocks.empty_item || is_heading(text) || text.starts_with("<!--");
    let quoted = text.starts_with('>') || (!starts_block && paragraph == Paragraph::Quoted);
    blocks.paragraph = match (none, quoted) {
        (true, _) => Paragraph::None,
        (false, true) => Paragraph::Quoted,
        (false, false) => Paragraph::Open,
    };
    fence
}

/// Open the list items whose markers start `text`, and return what follows them.
fn enter_items<'a>(
    indent: usize,
    mut text: &'a str,
    mut interrupting: bool,
    blocks: &mut Blocks,
) -> &'a str {
    let start = text.len();
    while let Some(item) = list_item(text) {
        if interrupting && !item.interrupts {
            break;
        }
        interrupting = false;
        blocks.items.push(indent + start - text.len() + item.width);
        blocks.empty_item = item.content.is_empty();
        text = item.content;
    }
    text
}

/// True when `text` is three or more `-`, `*` or `_`, with only blanks between.
fn is_thematic_break(text: &str) -> bool {
    let mut marks = text.chars().filter(|c| !matches!(c, ' ' | '\t'));
    marks.next().is_some_and(|first| {
        let rest = marks.try_fold(1, |count, c| (c == first).then_some(count + 1));
        matches!(first, '-' | '*' | '_') && rest.is_some_and(|count| count >= 3)
    })
}

/// True when `text` underlines a setext heading.
fn is_underline(text: &str) -> bool {
    let text = text.trim_end();
    !text.is_empty() && (text.bytes().all(|b| b == b'=') || text.bytes().all(|b| b == b'-'))
}

/// The start of a list item.
struct Item<'a> {
    /// The columns from the marker to the content of the item.
    width: usize,
    content: &'a str,
    /// It may start in the middle of a paragraph.
    interrupts: bool,
}

/// The list item that `text` starts: `-`, `*`, `+`, `1.` or `1)`, then one to
/// four spaces and the content, or nothing. Only a bullet or the number 1, with
/// content, interrupts a paragraph.
fn list_item(text: &str) -> Option<Item<'_>> {
    let number = text.trim_start_matches(|c: char| c.is_ascii_digit());
    let digits = &text[..text.len() - number.len()];
    let after = if digits.is_empty() {
        text.strip_prefix(['-', '*', '+'])?
    } else {
        number.strip_prefix(['.', ')'])?
    };
    let marker = text.len() - after.len();
    if after.trim().is_empty() {
        return Some(Item {
            width: marker + 1,
            content: "",
            interrupts: false,
        });
    }
    let content = after.trim_start_matches(' ');
    let spaces = after.len() - content.len();
    (1..=4).contains(&spaces).then(|| Item {
        width: marker + spaces,
        content,
        interrupts: digits.is_empty() || digits.trim_start_matches('0') == "1",
    })
}

/// One message per bare issue number outside code.
#[must_use]
pub fn bare_numbers(body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut blocks = Blocks::default();
    for line in body.lines() {
        if advance(line, &mut blocks) || blocks.fence.is_some() {
            continue;
        }
        out.extend(line_numbers(line));
    }
    out
}

fn line_numbers(line: &str) -> Vec<String> {
    let ticks: Vec<usize> = line.match_indices('`').map(|(index, _)| index).collect();
    let paired = ticks.len() - ticks.len() % 2;
    let in_span = |at: usize| {
        ticks[..paired]
            .chunks(2)
            .any(|pair| at >= pair[0] && at <= pair[1])
    };
    let mut out = Vec::new();
    let mut before: Option<char> = None;
    for (index, ch) in line.char_indices() {
        let bare_start = ch == '#'
            && !in_span(index)
            && before.is_none_or(|b| !(b.is_alphanumeric() || b == '&' || b == '/'));
        if bare_start {
            let digits: String = line[index + 1..]
                .chars()
                .take_while(char::is_ascii_digit)
                .collect();
            if !digits.is_empty() {
                out.push(format!(
                    "#{digits} is a bare issue number. Name the key instead"
                ));
            }
        }
        before = Some(ch);
    }
    out
}
