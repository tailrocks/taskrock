use super::Timestamp;

#[test]
fn timestamp_reads_the_times_that_github_writes() {
    assert_eq!(Timestamp::parse("1970-01-01T00:00:00Z"), Some(Timestamp(0)));
    assert_eq!(
        Timestamp::parse("2026-11-28T02:27:55Z"),
        Some(Timestamp(1_795_832_875))
    );
    assert_eq!(
        Timestamp::parse("2026-11-28T02:27:49.541491Z"),
        Some(Timestamp(1_795_832_869))
    );
    assert_eq!(
        Timestamp::parse("2024-03-01T00:00:00Z"),
        Some(Timestamp(1_709_251_200))
    );
}

#[test]
fn timestamp_refuses_anything_else() {
    let texts = [
        "",
        "2026-11-28",
        "2026-11-28T02:27:55",
        "2026-13-28T02:27:55Z",
        "x-y-zT1:2:3Z",
    ];
    for text in texts {
        assert_eq!(Timestamp::parse(text), None, "{text}");
    }
}

#[test]
fn timestamp_since_never_goes_below_zero() {
    assert_eq!(Timestamp(10).since(Timestamp(4)), 6);
    assert_eq!(Timestamp(4).since(Timestamp(10)), 0);
}

#[test]
fn timestamp_reads_the_date_header_of_a_response() {
    assert_eq!(
        Timestamp::parse_http_date("Wed, 02 Dec 2026 12:00:00 GMT"),
        Timestamp::parse("2026-12-02T12:00:00Z")
    );
    assert_eq!(
        Timestamp::parse_http_date(" Thu, 01 Jan 1970 00:00:00 GMT "),
        Some(Timestamp(0))
    );
}

#[test]
fn timestamp_refuses_a_date_header_in_any_other_form() {
    let texts = [
        "",
        "2026-12-02T12:00:00Z",
        "Wed, 02 Dec 2026 12:00:00",
        "Wed, 02 Dec 2026 12:00:00 UTC",
        "Wed, 02 Foo 2026 12:00:00 GMT",
        "Wed, 32 Dec 2026 12:00:00 GMT",
        "Wed, 02 Dec 2026 25:00:00 GMT",
    ];
    for text in texts {
        assert_eq!(Timestamp::parse_http_date(text), None, "{text}");
    }
}
