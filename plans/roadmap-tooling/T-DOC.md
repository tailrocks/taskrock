+++
key = "T-DOC"
title = "Record the design refinements in docs/design.md"
type = "Task"
parent = "E-DRAFT"
milestone = "v0.6.0"
agent = "tailrocks-docs-writer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

`docs/design.md` states the two owner decisions of 2026-12-08 and the design of large drafts, each next to the option that was rejected and the reason, in the style of the page. Nothing else changes.

## Decisions already made

- Edit only `docs/design.md`. Write each addition as a choice in the form of the page (Chosen, Rejected, Reason). Say which release ships it. Write nothing as shipped behavior that is not yet shipped.
- Edit 1, section "A small custom tool, and plain `gh` for the rest":
  - Append to **Chosen**: "`taskrock check <draft> --json` prints the parsed draft and its findings as JSON (schema 1, version 0.6.0). It is a flag of the command `check`, so the number of commands stays eleven. Tools that show a draft read it, so no second program parses the front matter."
  - Append to **Rejected**: "A `plan import` or `plan export` command, a `review serve` command in the binary, a `taskrock waves` command until a second roadmap needs a pull-in wave assignment, and a batch scheduler for `apply`."
  - Append to **Reason**: "`check --json` prints something `gh` cannot produce: only the tool parses a draft. The `export` that stays left out is the export of issues that already exist on GitHub."
  - In the list "Left out of version 1 on purpose", in the item that starts "Also left out.", add after "export and rewrite of issues": "(`check --json` prints a draft that is not on GitHub yet; it does not export GitHub)".
- Edit 2, section "A plan is a draft that is applied and then used up":
  - In **Rejected**, replace "A draft kept in the repository." by "A draft kept in the repository after `apply`."
  - Append to **Chosen**: "A large plan may be kept on a planning branch of a repository until `apply` finishes with exit code 0, so that its writers lose nothing. The branch is deleted in the same session. After `apply`, GitHub is the only copy."
  - Append to **Reason**: "A copy kept before `apply` is not a second copy of anything yet, because nothing on GitHub exists. A copy kept after `apply` goes stale, which is the reason it stays rejected."
- Edit 3: add the section `### A large draft holds a whole roadmap, and review is a package of this repository` after the section of edit 2, with this content:
  - **Chosen (0.6.0).** The folder of a draft is read recursively; folders whose name starts with `.` or `_` are skipped. An issue has its own `project`; its default is the `project` of `plan.toml`. `check` and `apply` take `--config <owner>=<file>` for each organization. `check --json` prints one document for every readable folder, with parse faults as findings and a plan hash. `apply --max-create <n>` stops before the (n+1)th creation, and a GitHub rate limit stops `apply` too; both exit with code 10, and the same command run again finishes the work, because the marker makes each creation idempotent and is trusted only when the authenticated user wrote it. `apply` writes only to the owner of `plan.toml`'s repository and to owners named with `--allow-owner`. `apply --marks <file>` refuses what is not approved at its current SHA-256, and the hash covers every front matter key and the `plan.toml` defaults.
  - **Chosen (0.6.0, the approval).** The approval hash is one written contract, `docs/approval-hash.md`, with a file of test vectors that the core and the review app both test against: the record of an issue (its text and routing, its part, the issue before it in that part, its owner-gate flag) in canonical JSON (sorted keys, no whitespace, normalised text) and SHA-256. `apply --result <file>` writes the apply result file (schema 1, `docs/apply-result.md`), the only file the review app reads for apply progress; `apply` never reads it back.
  - **Chosen (0.7.0, the gate).** The control for a real apply of the ChainArgos roadmap is a GitHub Actions workflow in a protected Environment: the apply runs only as the workflow `taskrock-apply` of the gate repository `ChainArgos/taskrock-gate` (it holds that workflow and `pin.json` and nothing else, so no pull request code runs beside the credential), whose Environment has the owner as its required reviewer and releases its secrets only to `main` (a rule of type branch `main`, not "Protected branches only"). The workflow runs a `taskrock` release pinned by SHA-256, and it holds a GitHub App installation token for each organization with Issues and Projects write and nothing else; the owner approves the deployment on GitHub after reading the run summary (commit, plan digest, counts, binary SHA-256). The agents' Apps can read, push the planning branch and start the workflow, and cannot create an issue in a roadmap repository until the first apply is done; after that they can, and `apply --verify` is the read that shows an issue that no draft planned. `--marks`, `--allow-owner` and the signed receipt are mistake guards (a stale approval, a retargeted plan, a click on another plan): an agent chooses its own command line, so no check inside the tool it runs can be the control. Threat model: a same-user agent is stopped by none of the review server, the marks or the receipt; only the workflow gate stops it, and only while the agent holds no write credential for the roadmap repositories. `<org>/.github/taskrock.toml`, the workflow file and its pinned SHA-256 are protected by a ruleset and `CODEOWNERS` that require the owner. A resume adopts an issue that holds the marker only when the journal lists it or its author is the run's login or an `adopt_authors` login of the organization config; any other issue with the marker is refused. The hash is computed by the core only; the review app takes it from `check --json` and keeps a TypeScript form of it as a test oracle. `apply` never updates an issue that exists, and says so.
  - **Rejected (the gate).** A check inside the tool as the control. A write token behind a 1Password prompt that an agent-chosen command can trigger, and a personal token that lasts 90 days: any process of the machine can use them. A nonce or a typed digest in the review app: it is a new auth layer that a same-user agent still reaches. A hash-chained approval log: once the owner approves the run it adds machinery and no control. A hash that the review app computes for itself in production.
  - **Rejected (the approval).** A hash of the issue's own text only: moving an approved task to another part, or making it an owner gate, would leave the approval current. A hash that each side computes in its own way from `JSON.stringify` and `serde_json`: the two drift without a test that shows it.
  - **Chosen (0.6.0 for waves, the Done when deadlock and owner casing; 0.8.0 for the rest).** Waves are ordered (`wave` on a `[[milestones]]` table or on an issue, the issue's own winning, and the part of the approval hash is the wave); `check` refuses a blocker in a later wave. One notation embeds a shared section: a fenced block `taskrock-embed` that names `<file>#<heading>` of the folder `_shared`. `check` also refuses a Done when that waits on itself, a body that names a file of the draft, an owner spelled in two ways, and titles and bodies a builder cannot use. The Initiative template has a `Risks` section. For an organization whose config sets `require_receipt`, `apply --marks` verifies a receipt signed with an SSH key held in 1Password, as a mistake guard.
  - **Chosen (the review app).** The local review app is the Bun workspace package `packages/taskrock-review` of this repository, run with `bunx taskrock-review@github:tailrocks/taskrock#<full commit sha>` (a tag can be moved by whoever can push it; a commit cannot). It reads `check --json`, binds `127.0.0.1` and calls no GitHub API. A mark is one for each issue and is tied to the SHA-256 that the owner saw, so an edit makes it out of date and a write on an old copy is refused. The package splits into its own repository only when a second consumer appears.
  - **Rejected.** A separate repository `tailrocks/taskrock-review`: there is one consumer, and the `check --json` and marks schemas are not yet stable, so two repositories would version one contract in two pull requests. Waves as a project field (see "Facts live in native GitHub features"). Relaxed blockers that stay in the draft and are ignored by one script: a blocker that is not real is deleted, with the reason in Decisions. A review server inside the Rust binary: it needs an HTTP dependency and a generated bundle with no owner in the crate. The package inside `taskrock-plugins`: that repository is cloned into every agent's cache. Marks keyed by a part or a group: an approval would survive an edit of a task, and the gate works on issues. A gate that claims to stop an agent without a secret: the marks file sits next to the draft, so only the workflow gate is a control.
  - **Reason.** In the roadmap session, 859 issues in 19 plans (38 repositories) needed a 2,736-line converter, four embed notations, a graph checker, a cross-plan blocker file and a batch scheduler, because the plan was written as prose and the draft could not hold it. With one draft, a cross-plan blocker is an ordinary key, and rerunning `apply` replaces the scheduler.
- Do not touch the other sections. Do not change `docs/structure.md`, `docs/setup.md` or `README.md`: each task that ships a feature updates them.

## Steps

1. Read `docs/design.md` and find the three places.
2. Make edit 1.
3. Make edit 2.
4. Make edit 3.
5. Run the Done when commands.

## Done when

- [ ] `git diff --name-only origin/main...HEAD` prints exactly `docs/design.md`
- [ ] `test "$(grep -Fc 'check <draft> --json' docs/design.md)" -ge 1 && test "$(grep -Fc 'planning branch' docs/design.md)" -ge 1 && test "$(grep -Fc 'packages/taskrock-review' docs/design.md)" -ge 1` exits 0
- [ ] `grep -Fc 'A draft kept in the repository after' docs/design.md` prints `1`, and `grep -Fc 'A draft kept in the repository.' docs/design.md` prints `0`
- [ ] `test "$(grep -Fc 'taskrock-apply' docs/design.md)" -ge 1 && test "$(grep -Fc 'same-user agent' docs/design.md)" -eq 1 && test "$(grep -c 'o[p] run\|biom[e]tric' docs/design.md)" -eq 0` exits 0 (the gate is the workflow, the threat model is stated once, and no text sends the owner to a 1Password credential prompt)
- [ ] `test "$(grep -c '^### ' docs/design.md)" -eq "$(( $(git show origin/main:docs/design.md | grep -c '^### ') + 1 ))"` exits 0 (one new section)
- [ ] `mise run check` exits 0

## Out of scope

- Any code, any other doc and the changelog.
- Rewriting sections other than the three edits.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = ["github-issues:write", "projects:write"]
owner_login = false
admin_scope = false
risk = ["security"]
```
