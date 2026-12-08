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
