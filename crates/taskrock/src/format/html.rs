//! Where GitHub links no issue number: everything but the text it shows, and
//! in that text code, comments, tags, links and the content of `<pre>`, `<code>`
//! and `<a>`. The other text of raw HTML is linked like any text.

use std::ops::Range;

use super::commonmark::{self, Part};

/// The elements whose content GitHub does not link.
const UNLINKED: [&str; 3] = ["pre", "code", "a"];

/// A piece of markup at the start of a string, with its length in bytes.
enum Markup<'a> {
    /// A comment, a declaration or a processing instruction.
    Comment(usize),
    /// A comment with no end, which takes the rest of the page.
    Unclosed,
    Open(&'a str, usize),
    Close(&'a str, usize),
}

/// Where a body has text that GitHub shows, and the byte ranges of that text
/// where a number is not linked.
#[derive(Default)]
pub(super) struct Unlinked {
    /// The text that GitHub shows, in order.
    text: Vec<Range<usize>>,
    /// The ranges where a number is not linked. They may overlap.
    ranges: Vec<Range<usize>>,
    /// The open elements of `UNLINKED`, each with the number of containers
    /// it is in. They stay open over blank lines, so Markdown text can be
    /// inside them, and end with the container they were opened in.
    open: Vec<(usize, usize)>,
    /// How many list items, block quotes, table cells and footnotes are open.
    depth: usize,
    /// Where the outermost open element starts.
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
                Part::Text => out.text.push(range),
                Part::Container => out.depth += 1,
                Part::ContainerEnd => out.leave(range.end),
                Part::Link => out.close_anchor(range.start),
                Part::LinkEnd => out.close_anchor(range.end),
                Part::HtmlBlock => block = (String::new(), range.start),
                Part::HtmlLine => {
                    let gap = range.start - block.1 - block.0.len();
                    block.0.extend(std::iter::repeat_n(' ', gap));
                    block.0.push_str(&body[range.clone()]);
                    out.text.push(range);
                }
                Part::HtmlBlockEnd => out.scan(&block.0, block.1, body.len()),
                Part::InlineHtml { quotes, image } => {
                    // Only a tag can open or close an element.
                    let html = &body[range.clone()];
                    if !image && !html.starts_with("<!") && !html.starts_with("<?") {
                        let html = commonmark::unquoted(html, quotes);
                        out.scan(&html, range.start, body.len());
                    }
                    out.ranges.push(range);
                }
            }
        }
        if !out.open.is_empty() {
            out.ranges.push(out.from..body.len());
        }
        out
    }

    /// True when GitHub links no number whose `#` is at byte `at`.
    pub(super) fn contains(&self, at: usize) -> bool {
        let next = self.text.partition_point(|range| range.end <= at);
        let shown = self.text.get(next).is_some_and(|range| range.start <= at);
        !shown || self.ranges.iter().any(|range| range.contains(&at))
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
                    self.element(name, start, true);
                    size
                }
                Markup::Close(name, size) => {
                    self.element(name, start + size, false);
                    size
                }
            };
            self.ranges.push(start..start + size);
            next = at + size;
        }
    }

    /// Opens or closes an element of `name`. `at` is where the hidden content
    /// starts or ends. A closing tag closes the last open element of its name,
    /// and an `<a>` closes the open `<a>`, as anchors do not nest.
    fn element(&mut self, name: &str, at: usize, opening: bool) {
        let Some(kind) = UNLINKED
            .iter()
            .position(|known| name.eq_ignore_ascii_case(known))
        else {
            return;
        };
        if opening {
            if UNLINKED[kind] == "a" {
                self.close_anchor(at);
            }
            if self.open.is_empty() {
                self.from = at;
            }
            self.open.push((kind, self.depth));
        } else if let Some(index) = self.open.iter().rposition(|(open, _)| *open == kind) {
            self.open.remove(index);
            if self.open.is_empty() {
                self.ranges.push(self.from..at);
            }
        }
    }

    /// Ends an open `<a>` at byte `at`. A Markdown link outside an image is an
    /// anchor too, where it opens and where it closes.
    fn close_anchor(&mut self, at: usize) {
        let Some(kind) = UNLINKED.iter().position(|name| *name == "a") else {
            return;
        };
        let before = self.open.len();
        self.open.retain(|(open, _)| *open != kind);
        if before > 0 && self.open.is_empty() {
            self.ranges.push(self.from..at);
        }
    }

    /// Ends the container that ends at byte `at`, and every element opened in it.
    fn leave(&mut self, at: usize) {
        let depth = self.depth;
        let was = self.open.len();
        self.open.retain(|(_, opened)| *opened < depth);
        if was > 0 && self.open.is_empty() {
            self.ranges.push(self.from..at);
        }
        self.depth = depth.saturating_sub(1);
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
