# Markdown plan check JSON, version 2

`taskrock check DIR --json` prints one JSON object for a Markdown plan. A complete
report exits 0. A report with any error exits 1 and can contain partial data.
Warnings appear in the findings and leave the report complete.
Consumers should check `schema_version` and use `complete` before publishing a snapshot.

[`print-shop.json`](print-shop.json) is the expected output for [`print-shop/`](print-shop/)
at 2027-02-09T13:00:00+07:00. This example includes two organizations, an open
prerequisite in another repository, an overdue task, and a milestone with
members in both projects. [`paper-fair/`](paper-fair/) holds one complete file for each item type.
[`collection.toml`](collection.toml) lists right plans that must pass and wrong
plans that must fail with their rule. `every_right_plan_passes` and
`every_wrong_plan_fails_with_its_rule` read it.

| Field | Meaning |
| --- | --- |
| `schema_version` | JSON format version, currently 2. |
| `complete` | True when the reader found no errors. |
| `evaluated_at_unix_seconds`, `evaluated_at_subsec_nanos` | UTC evaluation instant used for `late` and observation times. Add the nanosecond remainder to the whole Unix seconds. |
| `history` | `checked` when a prior plan tree was compared, `unavailable` when there was no usable Git baseline, or `incomplete` when required history or a baseline entry could not be read. The findings name the affected path and, when available, the baseline revision. An unreadable baseline entry is a warning. |
| `plan` | Version, stable ID, IANA zone, optional cutoff, optional time of the last successful refresh (`last_success`), prose and source. Null if the plan head cannot be read. |
| `items` | Successfully parsed, uniquely keyed items, ordered by relative path in byte order. |
| `counts` | Items and tasks, plus mutually exclusive effective status counts and a separate overdue count. `by_type` gives the item, effective status and overdue counts for each of `Project`, `Epic`, `Task` and `Milestone`, including empty types. |
| `findings` | Rule, severity (`error` or `warning`), message and source. Sorted by file, line, rule, severity and message. |

Sources use plan-relative slash-separated paths and one-based line numbers.
Items use the key within the plan and the qualified ID `plan-id/key`. Item
references remain local keys. `declared_status` is null when a tracked
milestone leaves its status out. The item carries its declared and effective
status, its resolved primary repository, additional repositories, owners,
routing, confidence, wave, deadlines and history, and the original Markdown
body. Absent scalar values are null and absent collections are empty. Opaque
engine bindings are copied as TOML values represented in JSON.
`unsupported_engines` lists the engines of the item that taskrock keeps but
cannot synchronize. Named times
retain their written RFC 3339 offset. A tracked milestone takes its deadline,
move history, status, and proof from its task. `tracking_moves` lists the
moves the milestone records itself while it tracks a task, and is empty for
every other item. `evidence` classifies the
effective `seen` as `legacy` for `legacy:unknown` and `witnessed` for
other observers. It is null when there is no observation.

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
  colocated `plan.toml`. It requires an `items/` directory. It reads ordinary
  `.md` files without following symlinks, skips dot and underscore directories,
  and reports case-folded path collisions, variants of `.md`, and `.markdown`
  files. `plan::files::present` compares exact directory entry names.
- `plan::validate::plan` validates the plan ID, version, time zone and
  reserved `retired_keys`. `plan::history::check` compares stored keys,
  item types and append-only deadline history with available local Git
  baselines. `plan::history::compare_deadline` requires an appended move for
  each change of the effective deadline and keeps recorded moves in place.
  `plan::history::tracking::compare` applies when a milestone starts, switches
  or ends tracking. It compares only the effective dates. When they differ,
  moves recorded since the baseline must lead from the previous date to the
  new one in the order of their time. The last move of the milestone and the
  task it now tracks must end at the new date. At one instant, moves of the
  old source come first, then the milestone's own, then those of the new
  source, because the date passes that way. A move that the baseline already
  holds does not count. When the
  new task's date was set earlier, the milestone records the move itself, in
  its own `moves` beside `tracks`. `plan::history::kept` keeps those moves in
  place while the milestone tracks the same task. `plan::validate::moves` asks
  them for a reason and their order in time, and lets them leave gaps, because
  the task's own moves lie between them.
  `plan::history::baseline::Baseline::skip` reports an old file or field
  that cannot be read as a warning and sets `history` to `incomplete`.
  Comparisons of readable data continue, so the commit that repairs a broken
  file passes. A plain directory works without Git installed. A Git checkout
  without Git, or a shallow checkout missing a required revision, is an error.
- `plan::validate::repos::check` checks repository spelling even for a
  local-only plan and accepts two or more slash-separated components. To validate against pinned organization configs, add a
  `[configs]` table to `PLAN.md` mapping each organization to a relative
  `taskrock.toml` file committed alongside that plan. With pins present,
  every declared repository must appear in its organization's project config.
- `plan::parse::engine::supported` names the engines taskrock knows, which is
  `github`. `plan::parse::engine::Closed::field` defines its keys: `issue`,
  `milestone`, `pulls`, `base` and `observed`. A reference accepts scalar
  `id`, `number`, `url` and `repo` fields. An issue uses one reference and
  pulls use an array. A milestone uses one reference, or an array in which
  `plan::parse::engine::Fields::bindings` requires an `owner/name` in every
  `repo` and one entry for each repository. `plan::validate::repos::identity`
  decides which spellings are one repository, here and in the item scope:
  letter case does not count. A projection base accepts scalar `title`,
  `body`, `description`, `type`, `parent`, `repo`, `milestone`, `status`,
  `deadline`, `size`, `project` and the eight builder and reviewer routing
  fields. Its `blocked_by` and `repos` fields are scalar arrays.
- Every other engine keeps its data whole, and nothing inside its nested
  values is judged. TOML puts a line written below an engine table into that
  table, so `plan::parse::engine::item_field` refuses these item fields as
  direct keys of an unknown engine, where they would otherwise disappear:
  `blocked_by`, `deadline`, `hold`, `moves`, `owners`, `parent`, `repo`,
  `repos`, `seen`, `started_at`, `tracks`, `wave`, the eight routing fields
  and a `milestone` given as a string. In GitHub's `observed`,
  `plan::parse::engine::delivery_field` refuses `hold`, `moves`, `seen`,
  `started_at`, `tracks` and `wave`.

  `key`, `type`, `title`, `status` and `confidence` are accepted as engine
  data, because an item without its own is already refused.
- `plan::parse::engine::check` reports each refused key at its TOML line.
- `plan::validate::head` requires checked acceptance boxes for declared
  completion, rejects observations later than the evaluation time and
  requires a `status` on every item except a milestone with `tracks`.
  `plan::graph::derive::state` requires a hold, a declared prerequisite or a
  tracked task for a declared blocked status. Effective status follows
  the remaining prerequisites, hold and tracked task. A milestone declared
  blocked whose tracked task is not blocked gets a warning. `plan::graph::blockers`
  rejects a prerequisite on the member's own milestone.
- `plan::schema::read` requires schema-shaped fences under `## Schemas`.
  `plan::schema::part` requires nonempty schema sides. Schema sides carry
  `provenance: "declared"`. A `base` reference is
  retained as written for later verification. `plan::schema::valid_base`
  uses the same `plan::validate::repos::repository` spelling check as
  item repository scope.
