use super::{bare_numbers, section};

#[test]
fn backticks_in_a_backtick_info_string_do_not_open_a_fence() {
    let body = "## A\n``` foo`\n## B\n#12\n## C\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(
        bare_numbers(body),
        ["#12 is a bare issue number. Name the key instead"]
    );
}

#[test]
fn tilde_fence_closes_only_with_enough_tildes() {
    let body = "## A\n~~~ info`\n```\n## B\n~~~~\n## C\n";
    assert_eq!(section(body, "B"), None);
    assert_eq!(section(body, "C").as_deref(), Some(""));
}

#[test]
fn backtick_fence_is_not_closed_by_tildes() {
    let body = "## A\n```\n~~~\n## B\n```\n## C\n";
    assert_eq!(section(body, "B"), None);
    assert_eq!(section(body, "C").as_deref(), Some(""));
}

#[test]
fn unclosed_fence_runs_to_the_end_of_the_document() {
    let body = "## A\n~~~\n## B\n#12\n";
    assert_eq!(section(body, "B"), None);
    assert_eq!(bare_numbers(body), Vec::<String>::new());
}

#[test]
fn four_space_indented_fence_like_line_is_not_a_fence() {
    let body = "## A\n    ```\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(
        bare_numbers(body),
        ["#12 is a bare issue number. Name the key instead"]
    );
}

#[test]
fn a_closing_fence_may_end_in_spaces_and_tabs() {
    let body = "## A\n```\ncode\n``` \t\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(
        bare_numbers(body),
        ["#12 is a bare issue number. Name the key instead"]
    );
}

#[test]
fn a_fence_opened_on_a_list_item_line_is_closed_by_its_indented_closer() {
    // `#7` is in the block. `#12` follows the closer, still in the list item.
    for body in [
        "## A\n- ```\n  #7\n  ```\n  #12\n## B\nb\n",
        "## A\n10. ~~~\n    #7\n    ~~~\n    #12\n## B\nb\n",
        "## A\n  * + ```\n      #7\n      ```\n      #12\n## B\nb\n",
    ] {
        assert_eq!(section(body, "B").as_deref(), Some("b"), "{body}");
        assert_eq!(
            bare_numbers(body),
            ["#12 is a bare issue number. Name the key instead"],
            "{body}"
        );
    }
}

#[test]
fn a_fence_in_a_list_item_hides_its_content_and_ends_with_the_item() {
    let inside = "## A\n1) ```\n\n   ## B\n   #12\n";
    assert_eq!(bare_numbers(inside), Vec::<String>::new());
    let left = "## A\n- ```\n  code\n## B\n#12\n";
    assert_eq!(section(left, "B").as_deref(), Some("#12"));
    assert_eq!(
        bare_numbers(left),
        ["#12 is a bare issue number. Name the key instead"]
    );
}

#[test]
fn a_fence_on_a_continuation_line_ends_with_its_list_item() {
    for body in [
        "## A\n- item\n  ```\n  code\n## B\n#12\n",
        "## A\n- item\n\n  more\n\n  ```\n  code\n## B\n#12\n",
        "## A\n- item\nlazy\n  ```\n  code\n## B\n#12\n",
        "## A\n- one\n  - two\n    ```\n    code\n## B\n#12\n",
    ] {
        assert_eq!(section(body, "B").as_deref(), Some("#12"), "{body}");
        assert_eq!(
            bare_numbers(body),
            ["#12 is a bare issue number. Name the key instead"],
            "{body}"
        );
    }
}

#[test]
fn a_fence_after_the_end_of_a_list_is_in_no_item() {
    for body in [
        "## A\n- item\n\ntext\n  ```\n## B\n",
        "## A\n- item\n# title\n  ```\n## B\n",
    ] {
        assert_eq!(section(body, "B"), None, "{body}");
    }
}

#[test]
fn a_hash_without_a_space_continues_the_list_paragraph() {
    for line in ["#12", "####### seven"] {
        let body = format!("## A\n- item\n{line}\n  ```\n  code\n## B\nb\n");
        assert_eq!(section(&body, "B").as_deref(), Some("b"), "{body}");
    }
}

#[test]
fn a_tab_indents_to_the_next_multiple_of_four() {
    for body in [
        "## A\n- ```\n\tcode\n  ```\n## B\n#12\n",
        "## A\n- item\n\n\t```\n\tcode\n\t```\n## B\n#12\n",
        "## A\n- item\n \t- ```\n\t  code\n\t  ```\n## B\n#12\n",
    ] {
        assert_eq!(section(body, "B").as_deref(), Some("#12"), "{body}");
        assert_eq!(
            bare_numbers(body),
            ["#12 is a bare issue number. Name the key instead"],
            "{body}"
        );
    }
}

#[test]
fn only_a_list_from_one_with_content_interrupts_a_paragraph() {
    for marker in ["2. ", "10) "] {
        let body = format!("## A\nparagraph\n{marker}```\n   #12\n## B\nb\n");
        assert_eq!(bare_numbers(&body).len(), 1, "{body}");
    }
    // `===` left of the item continues its paragraph, and so does `2.` under it.
    let lazy = "## A\n- item\n===\n  2. ```\n     #12\n## B\nb\n";
    assert_eq!(bare_numbers(lazy).len(), 1);
    // `paragraph\n*` is one paragraph, so the fence is in no item.
    assert_eq!(section("## A\nparagraph\n*\n  ```\n## B\n", "B"), None);
    for before in [
        "paragraph\n1. ",
        "paragraph\n- ",
        "paragraph\n\n2. ",
        "- item\n2. ",
        "1. item\n2. ",
        "# title\n2. ",
        "text\n---\n2. ",
        "text\n===\n2. ",
        "***\n2. ",
        "<!-- note -->\n2. ",
        "> quote\n2. ",
        "> quote\nlazy\n2. ",
    ] {
        let body = format!("## A\n{before}```\n   #12\n## B\nb\n");
        assert_eq!(bare_numbers(&body), Vec::<String>::new(), "{before}");
        assert_eq!(section(&body, "B").as_deref(), Some("b"), "{before}");
    }
}

#[test]
fn a_marker_alone_on_its_line_starts_an_item() {
    for marker in ["-", "*", "1.", "-   "] {
        let body = format!("## A\n{marker}\n   ```\n   code\n## B\n#12\n");
        assert_eq!(section(&body, "B").as_deref(), Some("#12"), "{body}");
        assert_eq!(bare_numbers(&body).len(), 1, "{body}");
    }
    // An item that starts with a blank line is empty, so the fence is outside it.
    assert_eq!(section("## A\n-\n\n  ```\n## B\n", "B"), None);
}

#[test]
fn an_invalid_fence_opener_stays_in_the_list_paragraph() {
    let body = "## A\n- item\n``` foo`\n  ```\n  code\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(bare_numbers(body).len(), 1);
}

#[test]
fn a_marker_before_indented_code_still_starts_an_item() {
    let body = "## A\n-     code\n  ```\n  #7\n## B\n#12\n";
    assert_eq!(section(body, "B").as_deref(), Some("#12"));
    assert_eq!(
        bare_numbers(body),
        ["#12 is a bare issue number. Name the key instead"]
    );
}
