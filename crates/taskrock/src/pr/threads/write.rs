//! The two writes that settle a review thread: a reply, then a resolve.

use serde_json::json;

use crate::error::Error;
use crate::gh::Gh;
use crate::github::{graphql, send};
use crate::link::PullLink;
use crate::pr::snapshot::ThreadFact;

const RESOLVE: &str = "mutation($id: ID!) {
  resolveReviewThread(input: { threadId: $id }) { thread { isResolved } }
}";

/// The hidden line that ends every reply of taskrock and names its thread.
fn marker(thread: &ThreadFact) -> String {
    format!("<!-- taskrock:{} -->", thread.id)
}

fn has_marker(body: &str, marker: &str) -> bool {
    let mut fence: Option<(char, usize)> = None;
    for line in body.lines() {
        if let Some((character, length)) = fence {
            if let Some((closing, count, rest)) = fence_run(line)
                && closing == character
                && count >= length
                && rest.trim().is_empty()
            {
                fence = None;
            }
            continue;
        }
        if line.starts_with('>') {
            continue;
        }
        if let Some((character, length, rest)) = fence_run(line) {
            let valid_info = character == '~' || !rest.contains('`');
            if valid_info {
                fence = Some((character, length));
            } else if line == marker {
                return true;
            }
        } else if line == marker {
            return true;
        }
    }
    false
}

fn fence_run(line: &str) -> Option<(char, usize, &str)> {
    let trimmed = line.trim_start_matches(' ');
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let character = trimmed.chars().next()?;
    if character != '`' && character != '~' {
        return None;
    }
    let count = trimmed
        .chars()
        .take_while(|value| *value == character)
        .count();
    (count >= 3).then_some((character, count, &trimmed[character.len_utf8() * count..]))
}

/// Reply to `thread` with `text`, unless a reply of taskrock is already there,
/// then resolve it. A rerun after a crash between the two writes only resolves.
pub(super) fn settle(
    gh: &dyn Gh,
    link: &PullLink,
    thread: &ThreadFact,
    text: &str,
) -> Result<(), Error> {
    let marker = marker(thread);
    if !thread.bodies.iter().any(|body| has_marker(body, &marker)) {
        reply(gh, link, thread, &format!("{text}\n\n{marker}"))?;
    }
    resolve(gh, thread)
}

/// REST `POST pulls/<n>/comments/<first comment>/replies`.
fn reply(gh: &dyn Gh, link: &PullLink, thread: &ThreadFact, body: &str) -> Result<(), Error> {
    let path = format!(
        "{}/pulls/{}/comments/{}/replies",
        link.repo_path(),
        link.number,
        thread.first_comment_id
    );
    send(gh, "POST", &path, &json!({ "body": body })).map(drop)
}

/// GraphQL `resolveReviewThread`. It succeeds only when GitHub says the thread is resolved.
fn resolve(gh: &dyn Gh, thread: &ThreadFact) -> Result<(), Error> {
    let data = graphql(gh, RESOLVE, &json!({ "id": thread.id }))?;
    let resolved = data["resolveReviewThread"]["thread"]["isResolved"].as_bool();
    if resolved == Some(true) {
        Ok(())
    } else {
        Err(Error::NotResolved(thread.url.clone()))
    }
}
