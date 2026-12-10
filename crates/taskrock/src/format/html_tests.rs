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
fn an_html_block_hides_headings_and_issue_numbers() {
    for body in [
        "<div>\n## Z\n#99\n</div>\n\n## B\n#12\n",
        "<pre>\n\n## Z\n#99\n</pre>\n## B\n#12\n",
        "> <div>\n> #99\n\n## B\n#12\n",
        "## A\r\n<!--\r\n## Z\r\n#99\r\n-->\r\n## B\r\n#12\r\n",
    ] {
        assert_eq!(section(body, "Z"), None, "{body}");
        assert_eq!(section(body, "B").as_deref(), Some("#12"), "{body}");
        assert_eq!(numbers(body), ["#12"], "{body}");
    }
}

#[test]
fn a_comment_in_a_list_item_ends_with_the_item() {
    let body = "- item\n\n  <!--\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(numbers(body), ["#12"]);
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
    assert_eq!(numbers("see <kbd>#4</kbd>"), ["#4"]);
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
}

#[test]
fn tables_and_footnotes_are_read_as_github_reads_them() {
    // A code span does not cross the cells of a table.
    assert_eq!(numbers("| a ` |\n| - |\n| #1 ` |\n"), ["#1"]);
    // The indented line continues the footnote, so it is not code.
    assert_eq!(numbers("x[^1]\n\n[^1]: note\n\n    see #2\n"), ["#2"]);
}
