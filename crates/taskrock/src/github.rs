//! The GitHub REST API through the `gh` command.

use std::collections::BTreeMap;

use crate::error::Error;
use crate::gh::Gh;

pub mod items;
mod rate_limit;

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
/// Returns [`Error::RateLimit`] when GitHub reports `RATE_LIMITED`, [`Error::GraphQl`] when GitHub
/// answers with other errors, [`Error::Gh`] for other `gh` failures, and [`Error::Json`] when the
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
        let reset = rate_limit::graphql_reset(&answer);
        return Err(resolve_rate_limit(gh, "graphql", reset));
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
    match gh.run(args, input) {
        Ok(stdout) => {
            let response = response(&stdout, "");
            if rest_limited(&response) {
                return Err(resolve_rate_limit(gh, resource, response.reset));
            }
            Ok(response.body.to_owned())
        }
        Err(error) => {
            let (stderr, stdout) = gh_error_text(&error);
            let response = response(stdout, stderr);
            if rest_limited(&response) || is_rate_limit_text(stderr) {
                return Err(rate_limit_error(gh, &error, resource));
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
    reset: Option<String>,
    stderr: &'a str,
}

pub(crate) fn response_body(stdout: &str) -> &str {
    response(stdout, "").body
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
    let reset = headers
        .get("x-ratelimit-reset")
        .and_then(|value| rate_limit::format_reset(value));
    let status = status.or_else(|| status_from_stderr(stderr));
    Response {
        status,
        headers,
        body,
        reset,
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
        .is_some_and(|message| is_rate_limit_text(&message));
    message_limit
        || (matches!(response.status, Some(403 | 429))
            && response
                .headers
                .get("x-ratelimit-remaining")
                .is_some_and(|remaining| remaining == "0"))
        || is_rate_limit_text(response.stderr)
}

/// True when a line is an API rate-limit message, excluding URLs and documentation links.
pub(crate) fn is_rate_limit_text(text: &str) -> bool {
    text.lines().any(|line| {
        let lower = line.to_ascii_lowercase();
        let message = lower.split("://").next().unwrap_or(&lower);
        !message.contains("documentation_url")
            && (message.contains("rate limit")
                || message.contains("rate-limit")
                || message.contains("was submitted too quickly"))
    })
}

fn is_graphql_rate_limit(answer: &serde_json::Value) -> bool {
    answer
        .get("errors")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|errors| {
            errors.iter().any(|error| {
                error.get("type").and_then(serde_json::Value::as_str) == Some("RATE_LIMITED")
                    || error
                        .pointer("/extensions/code")
                        .and_then(serde_json::Value::as_str)
                        == Some("RATE_LIMITED")
            })
        })
}

/// Converts a recognized rate-limit error and makes one raw reset lookup when it has no reset.
pub(crate) fn rate_limit_error(gh: &dyn Gh, error: &Error, resource: &str) -> Error {
    let (stderr, stdout) = gh_error_text(error);
    let response = response(stdout, stderr);
    let reset = response
        .reset
        .or_else(|| rate_limit::reset_from_body(response.body))
        .or_else(|| rate_limit::reset_from_text(stderr));
    resolve_rate_limit(gh, resource, reset)
}

fn resolve_rate_limit(gh: &dyn Gh, resource: &str, reset: Option<String>) -> Error {
    let reset = reset.or_else(|| lookup_reset(gh, resource));
    Error::RateLimit {
        resource: resource.to_owned(),
        reset: reset.unwrap_or_else(|| "unavailable".to_owned()),
    }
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
        if is_rate_limit_text(stderr) {
            return rate_limit_error(
                gh,
                &error,
                if error.to_string().contains("graphql") {
                    "graphql"
                } else {
                    "core"
                },
            );
        }
        let parsed = serde_json::from_str(stdout).ok();
        if let Some(answer) = parsed.as_ref() {
            if is_graphql_rate_limit(answer) {
                let reset = rate_limit::graphql_reset(answer);
                return resolve_rate_limit(gh, "graphql", reset);
            }
            if let Some(message) = error_messages(answer).filter(|_| {
                !stderr
                    .lines()
                    .next()
                    .is_some_and(|line| line.contains("(HTTP "))
            }) {
                return Error::GraphQl { message };
            }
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
