# The apply result file, schema 1

`taskrock apply <draft> --result <file>` writes this file. The review app reads it (default path `<draft>/.review/applied.json`) to show apply progress and the key-to-issue map. The task `apply --result` is its only producer; the task `Export the change requests, show apply progress and the key-to-issue map` is its only reader. The file holds no secret.

The file is output, never input. A rerun does not read it: `apply` finds what exists from the markers on GitHub (the rule of the task `apply resumes only from markers it wrote`) and writes the file again from that. So a deleted or stale file cannot change what `apply` creates.

## Shape

Keys are camelCase, written in this order. `null` is written for an absent optional value. Times are UTC ISO 8601 with a `Z` and whole seconds, `2026-12-14T09:30:05Z`.

```json
{
  "schema": 1,
  "plan": "chainargos",
  "digest": "sha256:<64 hex>",
  "state": "running",
  "total": 1019,
  "done": 412,
  "created": 400,
  "existing": 12,
  "failed": 1,
  "failures": [{ "key": "P03-A0-7", "message": "GitHub answered 422: the milestone does not exist", "at": "2026-12-14T09:31:40Z" }],
  "startedAt": "2026-12-14T09:30:05Z",
  "updatedAt": "2026-12-14T09:32:10Z",
  "finishedAt": null,
  "resumeAt": null,
  "keyToIssue": {
    "P03-A0-1": { "repo": "ChainArgos/platform", "number": 1021, "url": "https://github.com/ChainArgos/platform/issues/1021", "outcome": "created", "at": "2026-12-14T09:30:41Z" }
  }
}
```

| key | meaning |
|---|---|
| `schema` | the number `1` |
| `plan` | `plan.id` of the draft |
| `digest` | `plan.digest` of `check --json` for the draft this run applied (the signed receipt signs the same value, so a reader can tell which draft was applied) |
| `state` | `running` (the run is in progress), `done` (every issue exists), `budget` (stopped on `--max-create`; run the same command again), `rate_limit` (stopped on a GitHub rate limit; `resumeAt` says when), `failed` (stopped on an error that a rerun will not fix by waiting) |
| `total` | the number of issues in the draft |
| `done` | the number of issues that exist on GitHub with this plan's marker after this write: `created + existing`, and the number of keys of `keyToIssue` |
| `created` | issues this run created |
| `existing` | issues this run found already created by an earlier run |
| `failed` | the number of entries of `failures` |
| `failures` | one entry for each issue whose creation failed in this run and has not been created since: `key`, the text of the error and when it happened |
| `startedAt` | when this run started |
| `updatedAt` | when this write was made |
| `finishedAt` | when the run ended, `null` while `state` is `running` |
| `resumeAt` | only with `state` `rate_limit`: the time at which GitHub says the limit resets; `null` otherwise |
| `keyToIssue` | the draft key of each issue that exists, to `repo`, `number`, `url`, `outcome` (`created` or `existing`) and `at` |

## Rules

- Invariants the writer keeps and the reader may rely on: `done == created + existing == the number of keys of keyToIssue`; `failed == failures.length`; `done + failed <= total`; `state` is `done` only when `done == total` and `failed == 0`; `finishedAt` is `null` exactly when `state` is `running`; `resumeAt` is not `null` exactly when `state` is `rate_limit`.
- Written at the start of the run (state `running`, `done` counts the issues found), after each issue at most once a second, and at every end: done, budget, rate limit, error and Ctrl-C. A dry run writes nothing.
- Written atomically: the text goes to `<file>.tmp` in the same folder and is renamed over the file, so a reader never sees half a file.
- A run that ends with an error before it listed GitHub writes `state` `failed`, `total` from the draft and `done` 0.
- The journal (`--journal`) stays the append-only log of the same events. Both are written by the same code from the same events, so they cannot disagree about a count.

## Example

`applied.example.json` next to this page is the file of a run that stopped on its budget. The task `apply --result` copies it to `crates/taskrock/fixtures/apply-result/budget.json`, and the test of the writer and the test of the reader (`journal-schema` of the review app) both parse it.
