//! The GitHub REST API through the `gh` command.

use std::collections::BTreeMap;

use crate::error::{Error, Reset};
use crate::gh::Gh;

pub mod items;
mod rate_limit;

#[cfg(test)]
mod dated_tests;
#[cfg(test)]
mod tests;

/// `gh api --include <path>`. Returns the parsed JSON.
///
/// # Errors
///
/// Returns [`Error::Gh`] when `gh` fails, [`Error::RateLimit`] when GitHub's budget is exhausted,
/// and [`Error::Json`] when the output is not JSON.
pub fn get(gh: &dyn Gh, path: &str) -> Result<serde_json::Value, Error> {
    rest(gh, &["api", path, "--include"], None, "core")
}

/// Runs an arbitrary REST request with response headers and returns its body as text.
///
/// # Errors
///
/// Returns [`Error::Gh`] when `gh` fails and [`Error::RateLimit`] when GitHub's budget is
/// exhausted.
pub fn get_raw(gh: &dyn Gh, args: &[&str]) -> Result<String, Error> {
    let mut args = args.to_vec();
    args.push("--include");
    rest_text(gh, &args, None, "core")
}

/// `gh api --include <path>`. Returns the parsed JSON and the `Date` header of the answer: the
/// time of GitHub when it answered, which is not the time of this machine. The header is `None`
/// when the output has no headers or no `Date`.
///
/// # Errors
///
/// Returns [`Error::Gh`] when `gh` fails, [`Error::RateLimit`] when GitHub's budget is exhausted
/// and [`Error::Json`] when the body is not JSON.
pub fn get_dated(gh: &dyn Gh, path: &str) -> Result<(serde_json::Value, Option<String>), Error> {
    let stdout = rest_checked(gh, &["api", "--include", path], None, "core")?;
    let answer = response(&stdout, "");
    Ok((parse(answer.body)?, answer.headers.get("date").cloned()))
}

/// `gh api --paginate --slurp <path>`. GitHub returns one array per page.
/// This returns the items of all pages as one list.
///
/// # Errors
///
/// Returns [`Error::Gh`] when `gh` fails, [`Error::RateLimit`] when GitHub's budget is exhausted,
/// and [`Error::Json`] when the output is not JSON.
pub fn get_all(gh: &dyn Gh, path: &str) -> Result<Vec<serde_json::Value>, Error> {
    let stdout = rest_text(gh, &["api", "--paginate", "--slurp", path], None, "core")?;
    let pages: Vec<Vec<serde_json::Value>> =
        serde_json::from_str(&stdout).map_err(|error| Error::Json(error.to_string()))?;
    Ok(pages.into_iter().flatten().collect())
}

/// `gh api --include -X <method> <path> --input -` with `body` as the input.
/// Returns the parsed JSON, or `Value::Null` when the output is empty.
///
/// # Errors
///
/// Returns [`Error::Gh`] when `gh` fails, [`Error::RateLimit`] when GitHub's budget is exhausted,
/// and [`Error::Json`] when the output is not JSON.
pub fn send(
    gh: &dyn Gh,
    method: &str,
    path: &str,
    body: &serde_json::Value,
) -> Result<serde_json::Value, Error> {
    let input = body.to_string();
    let stdout = rest_text(
        gh,
        &["api", "-X", method, path, "--input", "-", "--include"],
        Some(&input),
        "core",
    )?;
    if stdout.trim().is_empty() {
        Ok(serde_json::Value::Null)
    } else {
        parse(&stdout)
    }
}

/// POST a GraphQL query through `gh api graphql --input -` with
/// `{"query": ..., "variables": ...}`. Returns `data`.
///
/// # Errors
///
/// Returns [`Error::RateLimit`] when GitHub reports an exhausted budget, [`Error::GraphQl`] when
/// GitHub answers with other errors, [`Error::Gh`] for other `gh` failures, and [`Error::Json`] when the
/// output is not JSON.
pub fn graphql(
    gh: &dyn Gh,
    query: &str,
    variables: &serde_json::Value,
) -> Result<serde_json::Value, Error> {
    let input = serde_json::json!({"query": query, "variables": variables}).to_string();
    let stdout = gh
        .run(&["api", "graphql", "--input", "-"], Some(&input))
        .map_err(|error| answered(gh, error))?;
    let mut answer = parse(&stdout)?;
    if is_graphql_rate_limit(&answer) {
        return Err(limit_error(gh, "graphql", &response(&stdout, "")));
    }
    if let Some(message) = error_messages(&answer) {
        return Err(Error::GraphQl { message });
    }
    Ok(answer
        .get_mut("data")
        .map_or(serde_json::Value::Null, serde_json::Value::take))
}

fn rest(
    gh: &dyn Gh,
    args: &[&str],
    input: Option<&str>,
    resource: &str,
) -> Result<serde_json::Value, Error> {
    let stdout = rest_text(gh, args, input, resource)?;
    if stdout.trim().is_empty() {
        Ok(serde_json::Value::Null)
    } else {
        parse(&stdout)
    }
}

fn rest_text(
    gh: &dyn Gh,
    args: &[&str],
    input: Option<&str>,
    resource: &str,
) -> Result<String, Error> {
    let stdout = rest_checked(gh, args, input, resource)?;
    Ok(response(&stdout, "").body.to_owned())
}

/// The whole output of one REST call, headers included, unless GitHub says the budget is out.
fn rest_checked(
    gh: &dyn Gh,
    args: &[&str],
    input: Option<&str>,
    resource: &str,
) -> Result<String, Error> {
    match gh.run(args, input) {
        Ok(stdout) => {
            let response = response(&stdout, "");
            if rest_limited(&response) {
                return Err(limit_error(gh, resource, &response));
            }
            Ok(stdout)
        }
        Err(error) => {
            let (stderr, stdout) = gh_error_text(&error);
            let response = response(stdout, stderr);
            if rest_limited(&response) {
                return Err(limit_error(gh, resource, &response));
            }
            Err(error)
        }
    }
}

fn gh_error_text(error: &Error) -> (&str, &str) {
    match error {
        Error::Gh { stderr, stdout, .. } => (stderr, stdout),
        _ => ("", ""),
    }
}

struct Response<'a> {
    status: Option<u16>,
    headers: BTreeMap<String, String>,
    body: &'a str,
    stderr: &'a str,
}

fn response<'a>(stdout: &'a str, stderr: &'a str) -> Response<'a> {
    let mut status = None;
    let mut headers = BTreeMap::new();
    let mut body = stdout;
    let mut in_headers = false;
    for (index, line) in stdout.lines().enumerate() {
        if index == 0 && line.starts_with("HTTP/") {
            status = status_number(line);
            in_headers = true;
        } else if in_headers && line.is_empty() {
            body = stdout.split_once("\r\n\r\n").map_or_else(
                || stdout.split_once("\n\n").map_or(stdout, |(_, tail)| tail),
                |(_, tail)| tail,
            );
            break;
        } else if in_headers && let Some((name, value)) = line.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_owned());
        }
    }
    let status = status.or_else(|| status_from_stderr(stderr));
    Response {
        status,
        headers,
        body,
        stderr,
    }
}

fn status_number(line: &str) -> Option<u16> {
    line.split_whitespace().nth(1)?.parse().ok()
}

fn status_from_stderr(stderr: &str) -> Option<u16> {
    let marker = "(HTTP ";
    let start = stderr.find(marker)? + marker.len();
    stderr[start..].split(')').next()?.parse().ok()
}

fn rest_limited(response: &Response<'_>) -> bool {
    let message_limit = serde_json::from_str::<serde_json::Value>(response.body)
        .ok()
        .and_then(|value| {
            value
                .get("message")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
        .is_some_and(|message| is_rate_limit_message(&message));
    message_limit
        || (matches!(response.status, Some(403 | 429))
            && response
                .headers
                .get("x-ratelimit-remaining")
                .is_some_and(|remaining| remaining == "0"))
        || is_rate_limit_text(response.stderr)
}

fn is_rate_limit_message(message: &str) -> bool {
    rate_limit_prefix(message)
}

/// True when a `gh` error line starts with a known GitHub rate-limit message.
pub(crate) fn is_rate_limit_text(text: &str) -> bool {
    text.lines().map(str::trim).any(|line| {
        let message = line.strip_prefix("gh: ").unwrap_or(line);
        rate_limit_prefix(message)
    })
}

fn rate_limit_prefix(message: &str) -> bool {
    [
        "API rate limit exceeded",
        "API rate limit already exceeded",
        "You have exceeded a secondary rate limit",
        "secondary rate limit",
        "was submitted too quickly",
    ]
    .iter()
    .any(|prefix| message.starts_with(prefix))
}

fn is_graphql_rate_limit(answer: &serde_json::Value) -> bool {
    answer
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|errors| {
            errors.iter().any(|error| {
                let field = |name| error.get(name).and_then(serde_json::Value::as_str);
                matches!(field("type"), Some("RATE_LIMITED" | "RATE_LIMIT"))
                    || field("code") == Some("graphql_rate_limit")
            })
        })
}

/// Converts a recognized rate-limit failure of `gh` into [`Error::RateLimit`].
pub(crate) fn rate_limit_error(gh: &dyn Gh, error: &Error, resource: &str) -> Error {
    let (stderr, stdout) = gh_error_text(error);
    limit_error(gh, resource, &response(stdout, stderr))
}

/// `retry-after` wins. A secondary limit without it has an unknown reset: the reset times of the
/// primary window say nothing about it. A primary limit takes the reset of the response, else
/// makes one `gh api rate_limit` lookup.
fn limit_error(gh: &dyn Gh, resource: &str, response: &Response<'_>) -> Error {
    let retry_after = response.headers.get("retry-after");
    let reset = match retry_after.and_then(|seconds| seconds.parse().ok()) {
        Some(seconds) => Reset::RetryAfter(seconds),
        None if is_secondary(response) => Reset::Unknown,
        None => response
            .headers
            .get("x-ratelimit-reset")
            .and_then(|value| rate_limit::format_reset(value))
            .or_else(|| rate_limit::reset_from_body(response.body))
            .or_else(|| rate_limit::reset_from_text(response.stderr))
            .or_else(|| lookup_reset(gh, resource))
            .map_or(Reset::Unknown, Reset::At),
    };
    Error::RateLimit {
        resource: resource.to_owned(),
        reset,
    }
}

fn is_secondary(response: &Response<'_>) -> bool {
    [response.body, response.stderr].iter().any(|text| {
        text.contains("secondary rate limit") || text.contains("was submitted too quickly")
    })
}

fn lookup_reset(gh: &dyn Gh, resource: &str) -> Option<String> {
    let stdout = gh.run_once(&["api", "rate_limit"], None).ok()?;
    let response = response(&stdout, "");
    let answer: serde_json::Value = serde_json::from_str(response.body).ok()?;
    answer
        .pointer(&format!("/resources/{resource}/reset"))
        .or_else(|| answer.pointer("/resources/core/reset"))
        .or_else(|| answer.pointer("/rate/reset"))
        .and_then(rate_limit::reset_value)
}

/// The real `gh` exits 1 when a 200 GraphQL answer has `errors`; other failed answers stay errors.
fn answered(gh: &dyn Gh, error: Error) -> Error {
    if let Error::Gh { stderr, stdout, .. } = &error {
        let answer: Option<serde_json::Value> = serde_json::from_str(stdout).ok();
        if is_rate_limit_text(stderr) || answer.as_ref().is_some_and(is_graphql_rate_limit) {
            return rate_limit_error(gh, &error, "graphql");
        }
        let first_line_has_status = stderr
            .lines()
            .next()
            .is_some_and(|line| line.contains("(HTTP "));
        if let Some(message) = answer
            .as_ref()
            .and_then(error_messages)
            .filter(|_| !first_line_has_status)
        {
            return Error::GraphQl { message };
        }
    }
    error
}

/// The messages of a non-empty `errors` array, joined by `; `.
fn error_messages(answer: &serde_json::Value) -> Option<String> {
    let errors = answer
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .filter(|errors| !errors.is_empty())?;
    let messages: Vec<&str> = errors
        .iter()
        .map(|error| {
            error
                .get("message")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("unknown error")
        })
        .collect();
    Some(messages.join("; "))
}

/// True when `error` is `Error::Gh` and its text contains `(HTTP <code>)`.
#[must_use]
pub fn is_status(error: &Error, code: u16) -> bool {
    match error {
        Error::Gh { .. } => error.to_string().contains(&format!("(HTTP {code})")),
        _ => false,
    }
}

fn parse(stdout: &str) -> Result<serde_json::Value, Error> {
    serde_json::from_str(stdout).map_err(|error| Error::Json(error.to_string()))
}
