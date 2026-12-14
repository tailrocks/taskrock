use super::{bare_numbers, section};

fn numbers(body: &str) -> Vec<String> {
    bare_numbers(body)
        .iter()
        .filter_map(|message| message.split(' ').next().map(str::to_owned))
        .collect()
}

#[test]
fn a_multi_line_comment_hides_headings_and_issue_numbers() {
    let body = "## A\n<!--\n## Z\n#99\n-->\n#12\n## B\nb\n";
    assert_eq!(section(body, "Z"), None);
    assert_eq!(
        section(body, "A").as_deref(),
        Some("<!--\n## Z\n#99\n-->\n#12")
    );
    assert_eq!(section(body, "B").as_deref(), Some("b"));
    assert_eq!(numbers(body), ["#12"]);
}

#[test]
fn an_unclosed_comment_hides_the_rest_of_the_body() {
    // The `<!--` leaves the empty list item, and the fence is part of the comment.
    for body in ["- \n<!--\n  ```\n## Z\n#99\n", "text\n\n<!--\n## Z\n#99\n"] {
        assert_eq!(section(body, "Z"), None, "{body}");
        assert_eq!(numbers(body), Vec::<String>::new(), "{body}");
    }
}

#[test]
fn an_html_block_hides_headings() {
    for body in [
        "<pre>\n\n## Z\n#99\n</pre>\n## B\n#12\n",
        "## A\r\n<!--\r\n## Z\r\n#99\r\n-->\r\n## B\r\n#12\r\n",
    ] {
        assert_eq!(section(body, "Z"), None, "{body}");
        assert_eq!(section(body, "B").as_deref(), Some("#12"), "{body}");
        assert_eq!(numbers(body), ["#12"], "{body}");
    }
}

#[test]
fn the_visible_text_of_an_html_block_is_linked() {
    let body = "<div>\n## Z\n#99\n</div>\n\n## B\nb\n";
    assert_eq!(section(body, "Z"), None);
    assert_eq!(numbers(body), ["#99"]);
    for body in [
        "<div>#12</div>",
        "<!-- x --> Fixes #12",
        "<!--\na\n--> #12",
        "<!--> #12 -->",
        "<!---> #12",
        "<!-- a --!> #12",
        "<?x ?> #12",
        "<![CDATA[a>#12]]>",
        "> <!--\n> #99\n> --> #12",
        "<div>\n`#12`\n</div>",
        "<div>a < #12 > b</div>",
        "<div a=b\"c>#12</div>",
        "<details><summary>#12</summary>\n</details>",
        "<pre></pre> #12",
        "<code>a</code > #12",
        "<div>\n</code>\n#12\n</div>",
    ] {
        assert_eq!(numbers(body), ["#12"], "{body}");
    }
}

#[test]
fn comments_tags_and_preformatted_content_are_not_linked() {
    for body in [
        "<div><!-- #1 --></div>",
        "<div><!-- x\n\n#1",
        "<div title=\"#1\">x</div>",
        "<div a = \"x>#1\">y</div>",
        "> <div\n> title=\"#1\">x</div>",
        "<div>a</ #1>b</div>",
        "<?x #1 ?>",
        "<![CDATA[#1]]>",
        "<PRE>#1</PRE>",
        "<div><code class=a>#1</code></div>",
        "<pre><code>a</code> #1</pre>",
        "<code><code>a</code> #1</code>",
        "<pre></code> #1",
        "a <code>#1</code> b",
        "<code/>#1",
        "a <code>\n\n#1\n\n</code>",
        "<div><code></div>\n\n#1",
    ] {
        assert_eq!(numbers(body), Vec::<String>::new(), "{body}");
    }
    assert_eq!(numbers("a <code>\n\n#1\n\n</code> #2"), ["#2"]);
}

#[test]
fn a_comment_in_a_list_item_ends_with_the_item() {
    let body = "- item\n\n  <!--\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    // GitHub renders nothing after the unclosed comment, so it links nothing.
    assert_eq!(numbers(body), Vec::<String>::new());
}

#[test]
fn a_blank_line_ends_an_html_block() {
    let body = "<details>\n<summary>s</summary>\n\n## B\n#12\n\n</details>\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12\n\n</details>"));
    assert_eq!(numbers(body), ["#12"]);
}

#[test]
fn inline_html_is_not_text_but_what_it_wraps_is() {
    assert_eq!(
        numbers("a <!-- #1 --> b <!--\n#2\n--> c"),
        Vec::<String>::new()
    );
    assert_eq!(numbers("<a title=\"#3\">x</a>"), Vec::<String>::new());
    // The parser takes the quote markers out of a tag, so it is longer in the body.
    assert_eq!(
        numbers("> a <b\n> c\n> d\n> t=\"#5\">"),
        Vec::<String>::new()
    );
    assert_eq!(numbers("see <kbd>#4</kbd>"), ["#4"]);
    assert_eq!(section("a <!--\n    ## B\n-->", "B"), None);
}

#[test]
fn indented_code_and_quoted_fences_are_code() {
    assert_eq!(numbers("text\n\n    #1\n"), Vec::<String>::new());
    assert_eq!(numbers("> ```\n> #2\n> ```\n"), Vec::<String>::new());
    assert_eq!(section("    ## B\n", "B"), None);
}

#[test]
fn a_code_span_is_read_as_commonmark_reads_it() {
    assert_eq!(numbers("a `x\n#1` b"), Vec::<String>::new());
    assert_eq!(numbers("``a ` #2``"), Vec::<String>::new());
    // Escaped backticks open no span.
    assert_eq!(numbers("\\`#3\\`"), ["#3"]);
    assert_eq!(section("a `x\n    ## B\n`", "B"), None);
}

#[test]
fn tables_and_footnotes_are_read_as_github_reads_them() {
    // A code span does not cross the cells of a table.
    assert_eq!(numbers("| a ` |\n| - |\n| #1 ` |\n"), ["#1"]);
    // The indented line continues the footnote, so it is not code.
    assert_eq!(numbers("x[^1]\n\n[^1]: note\n\n    see #2\n"), ["#2"]);
}

#[test]
fn any_raw_closing_tag_ends_a_raw_html_block() {
    // The `<pre>` element stays open past its block, so GitHub links nothing in it.
    let body = "<pre>\n</script>\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(numbers(body), Vec::<String>::new());
    for body in [
        "<pre>\n</PRE>\n## B\n#12\n",
        "<script>\n</pre>\n## B\n#12\n",
        "<STYLE>\n</textarea>\n## B\n#12\n",
        "> <textarea>\n> </Script>\n\n## B\n#12\n",
    ] {
        assert_eq!(section(body, "B").as_deref(), Some("#12"), "{body}");
        assert_eq!(numbers(body), ["#12"], "{body}");
    }
    assert_eq!(section("<script>\n</script >\n## B\n", "B"), None);
    // Only `pre` and `code` hide their content, whatever block they are in.
    assert_eq!(numbers("a <script> #1"), ["#1"]);
}

#[test]
fn a_quoted_declaration_ends_in_its_text_not_at_a_quote_marker() {
    for body in [
        "> text <!X\n> #99\n> x >\n",
        "> > a <!X\n> > #99\n> > x >\n",
        "- > a <!X\n  > #99\n  > x >\n",
        "> - a <!X\n>   #99\n>   x >\n",
        "> a <!X\n> `y` #99 <pre> >\n\ntext",
    ] {
        assert_eq!(numbers(body), Vec::<String>::new(), "{body}");
    }
    assert_eq!(numbers("> a <!X\n> #99\n> x >\n> #12\n"), ["#12"]);
    // With no `>` in the paragraph, the `<!` is text.
    assert_eq!(numbers("> a <!X\n> #99\n> x\n\n#5 >\n"), ["#99", "#5"]);
    assert_eq!(numbers("> a <!X #99\n> x\n\n#5 >\n"), ["#99", "#5"]);
    assert_eq!(numbers("> a <!X\n> `> #1`\n"), ["#1"]);
    assert_eq!(numbers("> a <!X\n> ## B\n> #12 >\n"), ["#12"]);
    assert_eq!(numbers("> # a <!X\n> #12 >\n"), ["#12"]);
    // Outside a quote that `>` is the end of the declaration.
    assert_eq!(numbers("a <!X\n    > #12\n"), ["#12"]);
}

#[test]
fn an_unclosed_element_ends_with_its_container() {
    for body in [
        "- uses <pre> here\n- fixes #1",
        "- uses <code> here\n- fixes #1",
        "- uses <a> here\n- fixes #1",
        "- <pre>\n\n#1",
        "> a <code>\n\n#1",
        "| <code> a | #1 |\n| - | - |\n",
        "x[^1]\n\n[^1]: a <pre> b\n\n#1\n",
        "- a <code>\n\n  - #9\n- #1",
    ] {
        assert_eq!(numbers(body), ["#1"], "{body}");
    }
    // An element opened outside the list stays open in its items.
    assert_eq!(numbers("a <code>\n\n- #1\n\n#2"), Vec::<String>::new());
}

#[test]
fn a_tag_across_quoted_lines_is_read_without_the_markers() {
    for body in [
        "> a <b\n> title=\"<pre>\">\n\n#5",
        "> a <b\n> title=\"<pre>\">\n> #5",
        "> > a <b\n> > title=\"<code>\">\n> > #5",
        "- > a <b\n  > title=\"<pre>\">\n  > #5",
    ] {
        assert_eq!(numbers(body), ["#5"], "{body}");
    }
}

#[test]
fn links_and_link_definitions_are_not_linked() {
    for body in [
        "<a href=\"https://example.com\">#1</a>",
        "<div><a href=x>\n#1\n</a></div>",
        "[#1](https://example.com)",
        "[x](#1)",
        "![#1](x.png)",
        "[x][r]\n\n[r]: https://example.com \"#1\"",
        "[//]: # (#1)",
        "[//]: # (a)\n[//]: # (#1)",
        "a <a href=x>![[two](y)](image.png) #1</a>",
    ] {
        assert_eq!(numbers(body), Vec::<String>::new(), "{body}");
    }
    assert_eq!(numbers("<a href=x>a</a> #2 [b](c) #3"), ["#2", "#3"]);
    for body in [
        "![<a>](image.png) #1",
        "![<code>](image.png)\n\n#1",
        "a <a href=x>one <a href=y>#9</a> #1",
        "a <a href=x>one [two](y) #1",
        "a [<a href=x>two](y) #1",
    ] {
        assert_eq!(numbers(body), ["#1"], "{body}");
    }
    assert_eq!(
        numbers("<a href=x>#9 <a href=y>#8</a>"),
        Vec::<String>::new()
    );
    assert_eq!(section("![<!--\n    ## A\n-->](image.png)", "A"), None);
}
