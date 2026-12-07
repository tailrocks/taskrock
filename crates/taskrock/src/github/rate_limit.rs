//! Reset-time parsing for GitHub rate-limit responses.

/// Reset time from GraphQL error extensions.
pub(super) fn graphql_reset(answer: &serde_json::Value) -> Option<String> {
    answer.get("errors")?.as_array()?.iter().find_map(|error| {
        [
            "/extensions/resetAt",
            "/extensions/reset",
            "/extensions/resetTime",
        ]
        .iter()
        .find_map(|pointer| error.pointer(pointer).and_then(reset_value))
    })
}

/// Converts a JSON number or string reset value to absolute UTC.
pub(super) fn reset_value(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::Number(number) => format_reset(&number.to_string()),
        serde_json::Value::String(text) => format_reset(text),
        _ => None,
    }
}

/// Converts a Unix time or UTC timestamp to a readable absolute UTC time.
pub(super) fn format_reset(value: &str) -> Option<String> {
    if let Ok(seconds) = value.parse::<i64>() {
        if seconds < 1_000_000_000 {
            return None;
        }
        return Some(unix_utc(seconds));
    }
    let utc = value
        .strip_suffix('Z')
        .or_else(|| value.strip_suffix("+00:00"))?;
    let (date, time) = utc.split_once('T')?;
    let time = time.get(..8)?;
    Some(format!("{date} {time} UTC"))
}

fn unix_utc(seconds: i64) -> String {
    let days = seconds.div_euclid(86_400);
    let day_seconds = seconds.rem_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    let hour = day_seconds / 3_600;
    let minute = day_seconds % 3_600 / 60;
    let second = day_seconds % 60;
    format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02} UTC")
}

/// Reset time found in an error body's reset extensions or message.
pub(super) fn reset_from_body(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    value
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .and_then(|errors| {
            errors.iter().find_map(|error| {
                [
                    "/extensions/resetAt",
                    "/extensions/reset",
                    "/extensions/resetTime",
                ]
                .iter()
                .find_map(|pointer| error.pointer(pointer).and_then(reset_value))
            })
        })
        .or_else(|| {
            value
                .get("message")
                .and_then(serde_json::Value::as_str)
                .and_then(reset_from_text)
        })
}

/// Parses a timestamp included in GitHub's error text.
pub(super) fn reset_from_text(text: &str) -> Option<String> {
    text.split_whitespace().find_map(|part| {
        let candidate = part.trim_matches(|ch: char| {
            !ch.is_ascii_alphanumeric() && !matches!(ch, '-' | ':' | 'T' | 'Z' | '+')
        });
        format_reset(candidate)
    })
}
