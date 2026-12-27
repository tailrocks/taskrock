# Markdown plan check JSON, version 1

`taskrock check DIR --json` prints one JSON object for a Markdown plan. A complete
report exits 0. A report with any error exits 1 and can contain partial data.
Consumers should check `schema_version` and use `complete` before publishing a snapshot.

[`print-shop.json`](print-shop.json) is the expected output for [`print-shop/`](print-shop/)
at 2027-02-09T13:00:00+07:00. This example includes two organizations, an open
prerequisite in another repository, an overdue task, and a milestone with
members in both projects.

| Field | Meaning |
| --- | --- |
| `schema_version` | JSON format version, currently 1. |
| `complete` | True when the reader found no errors. |
| `plan` | Version, stable ID, IANA zone, optional cutoff, prose and source. Null if the plan head cannot be read. |
| `items` | Successfully parsed, uniquely keyed items, ordered by relative path in byte order. |
| `counts` | Items and tasks, plus mutually exclusive effective status counts and a separate overdue count. Counts include projects, epics and milestones. |
| `findings` | Rule, severity, message and source. Sorted by file, line, rule, severity and message. |

Sources use plan-relative slash-separated paths and one-based line numbers.
Items use the key within the plan and the qualified ID `plan-id/key`. Item
references remain local keys. The item carries its declared and effective
status, its resolved primary repository, additional repositories, owners,
routing, confidence, wave, deadlines and history, and the original Markdown
body. Absent scalar values are null and absent collections are empty. Opaque
engine bindings are copied as TOML values represented in JSON. Named times
retain their written RFC 3339 offset. A tracked milestone takes its deadline,
move history, status, and proof from its task.

`blocked_by` and `blocks` are the forward and reverse views of explicit
prerequisites. `waiting_on` contains those prerequisites still unfinished,
along with unfinished prerequisites inherited from a tracked task. Edges and
waits are sorted by key. Parent completion and milestone tracking participate
in cycle checks. Membership alone adds no edge. `late` means the effective
status is unfinished and the injected evaluation time is strictly past the
effective deadline.

`schemas` groups declared schema edits by change ID. Each side includes the
qualified name, exact fenced content and a source span. Base references and
JSON request/response examples are inert declarations.

## Checking a plan

Run `taskrock check path/to/plan` for a summary or add `--json` for the
report. The reader accepts the plan and its scope with no Git checkout or
engine configuration. An unparseable plan head leaves the qualified item IDs
null. Engine datetimes and non-finite floats are represented as strings.

- `plan::files::read` accepts a directory with `PLAN.md` and refuses a
  colocated `plan.toml`. It reads ordinary Markdown under `items/` without
  following symlinks, skips dot and underscore directories and reports
  paths that collide under case folding.
- `plan::validate::plan` validates the plan ID, version, time zone and
  reserved `retired_keys`. `plan::history::check` compares stored keys,
  item types and append-only deadline history with available local Git
  baselines. Keep the plan directory and its files in Git to check changes
  against committed history.
- `plan::validate::repos::check` checks repository spelling even for a
  local-only plan. To validate against pinned organization configs, add a
  `[configs]` table to `PLAN.md` mapping each organization to a relative
  `taskrock.toml` file committed alongside that plan. With pins present,
  every declared repository must appear in its organization's project config.
- Schema sides carry `provenance: "declared"`. A `base` reference is
  retained as written for later verification.
