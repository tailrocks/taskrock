//! The parts of a body that `CommonMark` does not read as Markdown text, as
//! `pulldown-cmark` finds them, with the places where its 0.13.6 departs from
//! `CommonMark` 0.31.2 corrected. Every byte offset is one of the body as given.

use std::borrow::Cow;
use std::ops::Range;

use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};

/// One part, in the order the parser meets them.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Part {
    /// A code block or a code span.
    Code,
    /// The start of an HTML block, with the range of the whole block.
    HtmlBlock,
    /// A line of an HTML block, without the markers of quotes and lists.
    HtmlLine,
    HtmlBlockEnd,
    /// A tag, a comment, a declaration or a processing instruction in a line,
    /// inside `quotes` block quotes. In the description of an image, `image`
    /// is true: it is alt text there and makes no element.
    InlineHtml {
        quotes: usize,
        image: bool,
    },
    /// Text that GitHub shows outside any link or image.
    Text,
    /// A Markdown link opened, outside an image. It is an anchor, so it ends
    /// an open `<a>`.
    Link,
    /// A Markdown link closed, outside an image. It is an anchor, so it ends
    /// an open `<a>`.
    LinkEnd,
    /// The start of a list item, a block quote, a table cell or a footnote.
    Container,
    /// The end of a container, with the range of the whole container.
    ContainerEnd,
}

/// The parts of `body` with their byte ranges.
pub(super) fn parts(body: &str) -> Vec<(Part, Range<usize>)> {
    // GitHub reads tables and footnotes, and both change where code is.
    let options = Options::ENABLE_TABLES | Options::ENABLE_FOOTNOTES;
    let text = space_fence_tails(&one_raw_name(body));
    let events: Vec<_> = Parser::new_ext(&text, options).into_offset_iter().collect();
    let mut out = Vec::new();
    let mut nesting = Nesting::default();
    // Where the last declaration read here ends. What starts before is in it.
    let mut declared = 0;
    for (index, (event, range)) in events.iter().enumerate() {
        let Some(part) = nesting.part(event) else {
            continue;
        };
        let markup = !matches!(part, Part::Text | Part::Container | Part::ContainerEnd);
        if markup && range.start < declared {
            if range.end > declared && matches!(event, Event::Code(_)) && nesting.shown() {
                out.push((Part::Text, declared..range.end));
            }
            continue;
        }
        let inline = matches!(part, Part::InlineHtml { .. });
        if inline && nesting.quotes > 0 && ends_at_a_quote_marker(body, range) {
            // The `<!` is text when the paragraph has no `>` of its own.
            match declaration_end(body, range.end, &events[index + 1..]) {
                Some(end) => {
                    declared = end;
                    out.push((part, range.start..end));
                }
                None if nesting.shown() => out.push((Part::Text, range.clone())),
                None => {}
            }
            continue;
        }
        out.push((part, range.clone()));
    }
    out
}

/// How many block quotes, links and images an event is in.
#[derive(Default)]
struct Nesting {
    quotes: usize,
    links: usize,
    images: usize,
}

impl Nesting {
    /// The part that `event` is, if any. The description of an image is its
    /// alt text, so its text is not a part.
    fn part(&mut self, event: &Event<'_>) -> Option<Part> {
        Some(match event {
            Event::Start(Tag::BlockQuote(_)) => {
                self.quotes += 1;
                Part::Container
            }
            Event::End(TagEnd::BlockQuote(_)) => {
                self.quotes = self.quotes.saturating_sub(1);
                Part::ContainerEnd
            }
            Event::Start(Tag::Item | Tag::TableCell | Tag::FootnoteDefinition(_)) => {
                Part::Container
            }
            Event::End(TagEnd::Item | TagEnd::TableCell | TagEnd::FootnoteDefinition) => {
                Part::ContainerEnd
            }
            Event::Start(Tag::Link { .. }) => {
                self.links += 1;
                if self.images > 0 {
                    return None;
                }
                Part::Link
            }
            Event::End(TagEnd::Link) => {
                self.links = self.links.saturating_sub(1);
                if self.images > 0 {
                    return None;
                }
                Part::LinkEnd
            }
            Event::Start(Tag::Image { .. }) => {
                self.images += 1;
                return None;
            }
            Event::End(TagEnd::Image) => {
                self.images = self.images.saturating_sub(1);
                return None;
            }
            Event::Text(_) if self.shown() => Part::Text,
            Event::Start(Tag::CodeBlock(_)) | Event::Code(_) => Part::Code,
            Event::Start(Tag::HtmlBlock) => Part::HtmlBlock,
            Event::Html(_) => Part::HtmlLine,
            Event::End(TagEnd::HtmlBlock) => Part::HtmlBlockEnd,
            Event::InlineHtml(_) => Part::InlineHtml {
                quotes: self.quotes,
                image: self.images > 0,
            },
            _ => return None,
        })
    }

    /// True when GitHub shows the text of an event here as text.
    fn shown(&self) -> bool {
        self.links == 0 && self.images == 0
    }
}

/// True when the inline HTML at `range` is a declaration, such as `<!X>`, that
/// the parser ended at the `>` of a block quote. It looks for that `>` in the
/// source, markers included.
fn ends_at_a_quote_marker(body: &str, range: &Range<usize>) -> bool {
    let html = body[range.clone()].as_bytes();
    html.starts_with(b"<!")
        && html.get(2).is_some_and(u8::is_ascii_alphabetic)
        && is_marker(body, range.end - 1)
}

/// `html` with the first `quotes` quote markers of each line after the first
/// made spaces, at the same byte offsets. The parser reads a tag without them.
pub(super) fn unquoted(html: &str, quotes: usize) -> Cow<'_, str> {
    if quotes == 0 || !html.contains('\n') {
        return Cow::Borrowed(html);
    }
    let mut out = String::with_capacity(html.len());
    for (index, line) in html.split_inclusive('\n').enumerate() {
        let mut left = if index == 0 { 0 } else { quotes };
        for c in line.chars() {
            if left > 0 && c == '>' {
                out.push(' ');
                left -= 1;
            } else {
                if !matches!(c, ' ' | '\t') {
                    left = 0;
                }
                out.push(c);
            }
        }
    }
    Cow::Owned(out)
}

/// True when only quote markers and blanks are before byte `at` on its line.
fn is_marker(body: &str, at: usize) -> bool {
    let line = body[..at].rsplit('\n').next().unwrap_or_default();
    line.chars().all(|c| matches!(c, ' ' | '\t' | '>'))
}

/// Where the declaration ends: after the first `>` past `from` that is no quote
/// marker, in the inline content that `later` starts with.
fn declaration_end(body: &str, from: usize, later: &[(Event<'_>, Range<usize>)]) -> Option<usize> {
    let to = later
        .iter()
        .take_while(|(event, _)| is_inline(event))
        .map(|(_, range)| range.end)
        .max()?;
    body.get(from..to)?
        .match_indices('>')
        .map(|(at, _)| from + at)
        .find(|at| !is_marker(body, *at))
        .map(|at| at + 1)
}

fn is_inline(event: &Event<'_>) -> bool {
    matches!(
        event,
        Event::Text(_)
            | Event::Code(_)
            | Event::InlineHtml(_)
            | Event::FootnoteReference(_)
            | Event::SoftBreak
            | Event::HardBreak
            | Event::Start(
                Tag::Emphasis
                    | Tag::Strong
                    | Tag::Strikethrough
                    | Tag::Link { .. }
                    | Tag::Image { .. }
            )
            | Event::End(
                TagEnd::Emphasis
                    | TagEnd::Strong
                    | TagEnd::Strikethrough
                    | TagEnd::Link
                    | TagEnd::Image
            )
    )
}

/// `body` with the tags `pre`, `script`, `style` and `textarea` all named `pre`,
/// padded with spaces to the same byte offsets. In `CommonMark` (4.6) any of
/// their closing tags, in any case, ends an HTML block that any of them starts,
/// but pulldown-cmark 0.13.6 ends it only at the lowercase tag of the same name.
fn one_raw_name(body: &str) -> String {
    let mut out = body.to_owned();
    for (at, _) in body.match_indices('<') {
        let closing = body[at + 1..].starts_with('/');
        let start = at + 1 + usize::from(closing);
        for name in ["pre", "script", "style", "textarea"] {
            let end = start + name.len();
            let named = body.get(start..end);
            if !named.is_some_and(|found| found.eq_ignore_ascii_case(name)) {
                continue;
            }
            let next = body[end..].chars().next();
            let width = name.len();
            if closing && next == Some('>') {
                let width = width + 1;
                out.replace_range(start..=end, &format!("{:<width$}", "pre>"));
            } else if !closing && next.is_none_or(|c| c.is_ascii_whitespace() || c == '>') {
                out.replace_range(start..end, &format!("{:<width$}", "pre"));
            }
        }
    }
    out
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
