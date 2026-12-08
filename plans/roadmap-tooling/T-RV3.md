+++
key = "T-RV3"
title = "HTTP safety: loopback hosts, same-origin writes, security headers and a strict sanitiser"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RV2"]
milestone = "v0.7.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

Every response of the server carries the security headers (a CSP with `frame-ancestors 'none'`, `X-Frame-Options`, `nosniff`, no referrer); a request that names another host is refused; a write is accepted only from the app's own origin with a JSON body; plan text rendered in the browser cannot restyle the page, post a form or call another host. A test fails when any of them is removed.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- The prototype is the commit with the subject `chore(review): import the review page prototype` (find it with `git log --grep '^chore(review): import the review page prototype' --format=%H main`). It holds the review page of the roadmap session in the layout of its snapshot: flat `src/`, `server/`, `test/` and `scripts/`. Read a file with `git show <that commit>:packages/taskrock-review/<path>`. A task ports from it: copy a file, adapt it to the types of this package and split it when it is over 400 lines. A behavior that a test of the prototype checks must still be checked by a test of this package; the task names those tests.
- Port, do not redesign. The guards of the prototype are the floor, and each has a test that moves with it:
  - Host: a request whose host is not `127.0.0.1`, `localhost` or `[::1]` gets 421 (`this server answers on 127.0.0.1 and localhost only`). The port of the Host header must equal the port the server listens on.
  - Writes (`POST`, `PUT`, `PATCH`, `DELETE`): the `Origin` header must be present and equal the request's own origin, else 403 (`writes must come from this site`); a missing Origin is refused, not allowed. A write other than `DELETE` needs `content-type: application/json`, else 415. This is exactly the prototype's rule in `server/app.ts` `handle`; the weaker rule "refuse only a foreign Origin" is not acceptable.
  - Body size: `content-length` and the real byte count are both checked: 64 KiB for one mark, 1 MiB for a bulk body; 413 above.
  - Headers on every response, files, API, 304 and errors alike: `content-security-policy` `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'sha256-<hash of the one inline script of index.html, computed at start>'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`, `x-frame-options: DENY`, `x-content-type-options: nosniff`, `referrer-policy: no-referrer`. `securityHeaders(inlineScript)` and `inlineScriptOf(indexHtml)` of the prototype move to `src/server/headers.ts`. A start with an `index.html` that has no inline script, or two, fails with a readable message.
- Sanitiser (`src/app/md.ts`), an allowlist and not a list of what to forbid, so the next hostile attribute needs no new entry: `marked` renders every raw HTML token, block or inline, as escaped text (`renderer.html`), so the owner reads `<script>x</script>` and `<reason>` as written; the `title` of a link or an image is shown as visible text after the element and no `title` attribute survives; `DOMPurify` gets tags `a p br hr strong em del code pre blockquote ul ol li h1-h6 table thead tbody tr th td img input` and attributes `href src alt type checked disabled`, with `ALLOW_DATA_ATTR: false` and `ALLOW_ARIA_ATTR: false`, and no `FORBID_TAGS` or `FORBID_ATTR` list; `class`, `id`, `style`, `title`, `srcset` and `data-*` cannot survive by construction, and the classes the page needs (`task-list-item`, `contains-task-list`) are added by code after sanitising. The sanitiser may not let plan text hide itself or act: the owner approves what the browser shows, the builder reads the raw text, and the check rule `hidden-text` (contract: `_spec/hidden-text.md`) flags what the raw text hides. An `img` whose `src` is not a same-origin path or a `data:` image becomes its alt text; every link that does not start with `#/` gets `target="_blank"` and `rel="noopener noreferrer"`; the page has no inline event handler. A `marked.parse` that throws (3,000 nested quotes) renders the raw text in a `<pre>` with one sentence of reason. The inline `style=` attributes that the page's own markup uses stay allowed through `style-src 'unsafe-inline'`; plan text never reaches them.
- Plan text and agent replies are inert: `.markdown`, `[data-reply]` and `.hidden-raw` are inert zones (the click delegate of `T-RV6` ignores a `[data-act]` whose event path crosses one), and the page keeps no action state in the DOM. The proof that survives the next regression is a journey that clicks an injected control and asserts that the review store file is byte-identical afterwards.
- Structure: `src/server/guard.ts` exports `guard(handler, opts: { port: number; headers: Record<string, string> }): (req: Request) => Promise<Response>`, the one wrapper that checks Host, Origin, content type and body size and adds the headers to whatever the handler or the wrapper answers (an error from the handler becomes a 500 with the headers and no stack). `startServer` of the previous task wraps its handler with it; there is no route that is outside `guard`.
- Port these tests with their titles intact (the title is the proof that nothing was lost) into `test/server-safety.test.ts`, and the production cases into `test/prod.test.ts`: from `test/server.test.ts`: "a foreign Origin, a missing Origin and a text body are refused; the store is not touched"; "a request that names another host is refused (DNS rebinding)"; "unknown ids, oversize comments, oversize bodies and fields the client may not send are refused" (the parts about size and fields; the id parts move with the marks task); "static files, the API, data, a 304, a 404, a 403 and a 421 all carry them"; "the script hash in the policy is the hash of the inline script in index.html"; "the page has no inline event handler and no inline script besides the hashed one". From `test/prod.test.ts`: "every production response carries the security headers". From `test/journeys/security.test.ts`: all four ("hostile plan text renders inert: no foreign request, no style, form, id or remote image"; "a same-origin and a data: image survive; an image to another host becomes its alt text"; "the app loads under the policy with no violation, and the detector sees a violation when one happens"; "the styles of the page survive a plan section that tries to restyle the nav"). New tests: in `test/md.test.ts` (`happy-dom`), each payload `<button data-act="r-verdict">`, `<div class="tour">`, `<img srcset=...>`, `<reason>`, `<script>x</script>` and `[a](u "SECRET")` leaves no element with a `data-*`, `class`, `srcset` or `title` attribute, and the `textContent` holds the literal `<reason>` and `SECRET`; `"> ".repeat(3000)` returns without throwing and holds a `<pre>`; `test/md-closure.test.ts`, the closure oracle: for a corpus of hostile and ordinary Markdown, each with a unique marker `SECRET-n` (every construct of `_spec/hidden-text-vectors.json`, including `<script>`, `<style>`, `<template>`, `<dialog>`, media fallback, `<noscript>`, `<input type=hidden>`, `<div popover>`, `<map><area alt>`, `title=`, `alt=`, a link reference definition and an unclosed comment), the marker is in the `textContent` of the sanitised output or the hidden-text scan of the raw text has a hit, so a new hiding channel fails the test without anyone naming it; and in `test/journeys/security.test.ts` `an injected control in plan text, in an agent reply and in live DOM does nothing` (a real mouse click on a `<button data-act="...">` that is (a) in a stored plan body, (b) in an agent reply and (c) inserted into the live DOM, and the review store file is byte-identical after each click). The journeys need Chrome: the test finds it through `CHROME` or the macOS default path and fails with `Chrome is required: set CHROME` when it is missing; it does not skip.
- A new test `test/guard.test.ts` for the one rule the prototype did not have on this API: a `DELETE` with no Origin is refused; a `PUT` with the right Origin and a foreign Host is refused; a header that is removed by a mutation fails `every production response carries the security headers`.
- The renderer is lossless (R5-D9): what the builder agent reads, the page shows. `src/app/md.ts` overrides `table` (the header padded to the widest row; overflow cells shown), `code` (the whole info string as a caption), `link` (`text (destination)` whenever the text is empty or is not the destination) and `image` (always `[image: alt, src]`). The closure corpus rule of `test/md-closure.test.ts`: for every construct of the corpus, every non-whitespace token of the source is in `textContent` of the sanitised output, or `hiddenIn(raw)` is non-empty. The test is `the_lossless_corpus_keeps_every_token`.

## Steps

1. Write `guard.test.ts` and port the named tests; they fail.
2. Port `securityHeaders`, `inlineScriptOf` and the Host, Origin and size checks into `headers.ts` and `guard.ts`; wrap `startServer`.
3. Write the sanitiser of the decisions above into `md.ts`.
4. Run the Done when commands.
5. List in the pull request each mutation and the test it turned red: drop `frame-ancestors`; allow a missing Origin; skip the Host check; add `class` or `data-*` back to the attribute allowlist; render a raw HTML token as HTML; leave one response (a 304, a 404) without headers.

## Done when

- [ ] `bun run check` exits 0
- [ ] `bun test test/guard.test.ts test/server-safety.test.ts test/prod.test.ts test/md.test.ts test/md-closure.test.ts` exits 0 and its summary has no `fail`
- [ ] `bun test test/journeys/security.test.ts` exits 0 with Chrome installed
- [ ] `( bun src/cli.ts ../../crates/taskrock/fixtures/draft-good --port 4192 & P=$!; for i in $(seq 50); do curl -sf http://127.0.0.1:4192/api/info > /dev/null && break; sleep 0.2; done; curl -si http://127.0.0.1:4192/api/info | grep -ci '^content-security-policy:.*frame-ancestors .none.'; curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' http://127.0.0.1:4192/api/info; S=$?; kill $P; exit $S )` prints `1` and then `421`
- [ ] `grep -c 'frame-ancestors' src/server/headers.ts` prints `1` or more
- [ ] `bun test test/md-closure.test.ts -t 'the_lossless_corpus_keeps_every_token' 2>&1 | grep -cE '^ *1 pass'` prints `1` (the one test of this task named `the_lossless_corpus_keeps_every_token`; it prints `0` when the test is absent)
- [ ] `mise run check` exits 0

## Out of scope

- The marks API (the next task) and any view.
- CSRF tokens or cookies: there is no session; the Origin and Host rules are the defence, as in the prototype.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = ["security"]
```
