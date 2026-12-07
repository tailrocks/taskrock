+++
key = "O-CONFIG"
title = "Add taskrock-review to the project config and its releases to every repository"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["O-REPO"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The config `tailrocks/.github/taskrock.toml` lists `taskrock-review` among the repositories of the project `taskrock` and has the shared milestones `v0.5.3`, `v0.6.0` and `v0.7.0`, and `taskrock setup tailrocks` made GitHub match it.

## Question

Please edit the config and run setup. Only you can change `tailrocks/.github`.

1. In a clone of `tailrocks/.github`, in `taskrock.toml`, change the block of the project `key = "taskrock"` to `repos = ["taskrock", "taskrock-plugins", "taskrock-sandbox", "taskrock-review"]`.
2. Under that project, after its `[project.workflows]` table, add three tables: `[[project.milestone]]` with `title = "v0.5.3"` and `due = "2026-12-10"`, one with `title = "v0.6.0"` and `due = "2026-12-18"`, and one with `title = "v0.7.0"` and `due = "2026-12-31"`.
3. Run `taskrock check taskrock.toml`, then `taskrock setup tailrocks --file taskrock.toml --dry-run`, read its lines, then commit and push the file to `main`, then run `taskrock setup tailrocks`.

## Why it matters

The initiative checks that each repository of the project has the milestones, and the project views list the repository only when it is linked. Without the milestones in `taskrock-sandbox` that check can never pass.

## Recommended answer

Use the three due dates above. They are the dates of the preview design: the 0.5.3 release now, 0.6.0 for the draft and apply work, and 0.7.0 as the end-of-year stretch. Change a date if you want a different promise.

## Done when

- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/tailrocks/.github/contents/taskrock.toml | grep -c '"taskrock-review"'` prints `1`
- [ ] `for r in taskrock taskrock-plugins taskrock-sandbox taskrock-review; do gh api "repos/tailrocks/$r/milestones?state=all" --paginate --jq '[.[].title] | (index("v0.5.3") != null and index("v0.6.0") != null and index("v0.7.0") != null)'; done` prints `true` four times
- [ ] `taskrock setup tailrocks --dry-run | grep -c '^create'` prints `0`
