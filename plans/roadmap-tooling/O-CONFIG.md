+++
key = "O-CONFIG"
title = "Add the milestones and the Risks section to the organization configs"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["T-RISKS"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The config `tailrocks/.github/taskrock.toml` has the shared milestones `v0.5.3`, `v0.6.0`, `v0.7.0` and `v0.8.0` for the project `taskrock`, and its Initiative format lists `Risks`. The config of the ChainArgos organization lists `Risks` too. `taskrock setup tailrocks` made GitHub match.

## Question

Please approve the config pull requests and run setup. Only you can change the organization configs, and an agent prepares everything else: it opens one pull request in `tailrocks/.github` and one in the ChainArgos `.github` repository with the exact diff below, runs `taskrock check` on the changed file and `taskrock setup tailrocks --dry-run`, and pastes the output. Read the diff, merge both, then run the last step.

1. In `tailrocks/.github`, `taskrock.toml`: under the project `key = "taskrock"`, after its `[project.workflows]` table, add four tables: `[[project.milestone]]` with `title = "v0.5.3"` and `due = "2026-12-10"`, one with `title = "v0.6.0"` and `due = "2026-12-18"`, one with `title = "v0.7.0"` and `due = "2026-12-31"`, and one with `title = "v0.8.0"` and `due = "2027-01-15"`.
2. In the `[[issue_type]]` block of `Initiative` of each organization config, in both `file` and `build`, put `"Risks"` after `"Why"`.
3. Run `taskrock setup tailrocks`.

## Why it matters

The initiative checks that each repository of the project has the milestones, and the project views list a repository only when it is linked. The review app reads the risks of an Initiative from its `Risks` section, so the organization format must require it, as the built-in format of 0.7.0 does.

## Recommended answer

Use the four due dates above: the 0.5.3 release now, 0.6.0 for the draft, gate and apply work, 0.7.0 as the end-of-year stretch with the review app, and 0.8.0 for the schema explorers after the year end. Change a date if you want a different promise.

## Done when

- [ ] `for r in taskrock taskrock-plugins taskrock-sandbox; do gh api "repos/tailrocks/$r/milestones?state=all" --paginate --jq '[.[].title] | (index("v0.5.3") != null and index("v0.6.0") != null and index("v0.7.0") != null and index("v0.8.0") != null)'; done` prints `true` three times
- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/.github/contents/taskrock.toml | grep -c '"Risks"'` prints `2`
- [ ] `O=$(taskrock setup tailrocks --dry-run) && test -n "$O" && printf '%s\n' "$O" | grep -c '^create'` prints `0` (the dry run succeeds and prints something, so a failed or empty run does not pass)

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = []
```
