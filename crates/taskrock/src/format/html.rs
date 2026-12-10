//! Where GitHub links no issue number: code, comments, tags and the content of
//! `<pre>` and `<code>`. The other text of raw HTML is linked like any text.

use std::ops::Range;

use super::commonmark::{self, Part};

/// A piece of markup at the start of a string, with its length in bytes.
enum Markup<'a> {
    /// A comment, a declaration or a processing instruction.
    Comment(usize),
    /// A comment with no end, which takes the rest of the page.
    Unclosed,
    Open(&'a str, usize),
    Close(&'a str, usize),
}

/// The byte ranges of a body where a number is not linked. They may overlap.
#[derive(Default)]
pub(super) struct Unlinked {
    ranges: Vec<Range<usize>>,
    /// How many `<pre>` and `<code>` elements are open. They stay open over
    /// blank lines, so Markdown text can be inside them.
    open: [usize; 2],
    /// Where the outermost open one starts.
    from: usize,
}

impl Unlinked {
    pub(super) fn read(body: &str) -> Self {
        let mut out = Self::default();
        // The HTML block being read and where it starts. Its lines keep their
        // offsets, and the markers of quotes and lists become spaces.
        let mut block = (String::new(), 0);
        for (part, range) in commonmark::parts(body) {
            match part {
                Part::Code => out.ranges.push(range),
                Part::HtmlBlock => block = (String::new(), range.start),
                Part::HtmlLine => {
                    let gap = range.start - block.1 - block.0.len();
                    block.0.extend(std::iter::repeat_n(' ', gap));
                    block.0.push_str(&body[range]);
                }
                Part::HtmlBlockEnd => out.scan(&block.0, block.1, body.len()),
                Part::InlineHtml => {
                    // Only a tag can open or close an element.
                    let html = &body[range.clone()];
                    if !html.starts_with("<!") && !html.starts_with("<?") {
                        out.scan(html, range.start, body.len());
                    }
                    out.ranges.push(range);
                }
            }
        }
        if out.open != [0, 0] {
            out.ranges.push(out.from..body.len());
        }
        out
    }

    pub(super) fn contains(&self, at: usize) -> bool {
        self.ranges.iter().any(|range| range.contains(&at))
    }

    /// Reads the markup of `html`, which starts at byte `base` of a body of
    /// `length` bytes.
    fn scan(&mut self, html: &str, base: usize, length: usize) {
        let mut next = 0;
        for (at, _) in html.match_indices('<') {
            if at < next {
                continue;
            }
            let Some(markup) = markup(&html[at..]) else {
                continue;
            };
            let start = base + at;
            let size = match markup {
                Markup::Comment(size) => size,
                Markup::Unclosed => length - start,
                Markup::Open(name, size) => {
                    self.element(name, start, |open| open + 1);
                    size
                }
                Markup::Close(name, size) => {
                    self.element(name, start + size, |open| open.saturating_sub(1));
                    size
                }
            };
            self.ranges.push(start..start + size);
            next = at + size;
        }
    }

    /// Counts a tag of `name`. `at` is where the hidden content starts or ends.
    fn element(&mut self, name: &str, at: usize, count: impl Fn(usize) -> usize) {
        let Some(kind) = ["pre", "code"]
            .iter()
            .position(|known| name.eq_ignore_ascii_case(known))
        else {
            return;
        };
        let was = self.open;
        self.open[kind] = count(was[kind]);
        if was == [0, 0] {
            self.from = at;
        } else if self.open == [0, 0] {
            self.ranges.push(self.from..at);
        }
    }
}

/// The markup at the start of `html`, as a browser reads it. `html` starts
/// with `<`. None when that `<` is text.
fn markup(html: &str) -> Option<Markup<'_>> {
    if let Some(comment) = html.strip_prefix("<!--") {
        // `<!-->` and `<!--->` are whole comments.
        for empty in [">", "->"] {
            if comment.starts_with(empty) {
                return Some(Markup::Comment(4 + empty.len()));
            }
        }
        let end = ["-->", "--!>"]
            .iter()
            .filter_map(|end| comment.find(end).map(|at| (at, 4 + at + end.len())))
            .min();
        return Some(end.map_or(Markup::Unclosed, |(_, size)| Markup::Comment(size)));
    }
    let (closing, rest) = match html.strip_prefix("</") {
        Some(rest) => (true, rest),
        None => (false, &html[1..]),
    };
    if !rest.starts_with(|c: char| c.is_ascii_alphabetic()) {
        let other = closing || rest.starts_with(['!', '?']);
        return other.then(|| Markup::Comment(html.find('>').map_or(html.len(), |at| at + 1)));
    }
    let name = rest
        .split(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>')
        .next()?;
    let size = tag_length(html);
    Some(if closing {
        Markup::Close(name, size)
    } else {
        Markup::Open(name, size)
    })
}

/// The length of the tag at the start of `html`. A `>` in a quoted attribute
/// value does not end it.
fn tag_length(html: &str) -> usize {
    let mut quote = None;
    let mut value = false;
    for (at, byte) in html.bytes().enumerate() {
        match quote {
            Some(open) if byte == open => quote = None,
            Some(_) => {}
            None if byte == b'>' => return at + 1,
            None if value && matches!(byte, b'"' | b'\'') => {
                quote = Some(byte);
                value = false;
            }
            None if byte == b'=' => value = true,
            None if byte.is_ascii_whitespace() => {}
            None => value = false,
        }
    }
    html.len()
}
