# Markdown plan check JSON, version 2

`taskrock check DIR --json` prints one JSON object for a Markdown plan. A complete
report exits 0. A report with any error exits 1 and can contain partial data.
Consumers should check `schema_version` and use `complete` before publishing a snapshot.

[`print-shop.json`](print-shop.json) is the expected output for [`print-shop/`](print-shop/)
at 2027-02-09T13:00:00+07:00. This example includes two organizations, an open
prerequisite in another repository, an overdue task, and a milestone with
members in both projects.

| Field | Meaning |
| --- | --- |
| `schema_version` | JSON format version, currently 2. |
| `complete` | True when the reader found no errors. |
| `evaluated_at_unix_seconds`, `evaluated_at_subsec_nanos` | UTC evaluation instant used for `late` and observation times. Add the nanosecond remainder to the whole Unix seconds. |
| `history` | `checked` when a prior plan tree was compared, `unavailable` when there was no usable Git baseline, or `incomplete` when required history or a baseline entry could not be read. The findings name the affected path and, when available, the baseline revision. |
| `plan` | Version, stable ID, IANA zone, optional cutoff, prose and source. Null if the plan head cannot be read. |
| `items` | Successfully parsed, uniquely keyed items, ordered by relative path in byte order. |
| `counts` | Items and tasks, plus mutually exclusive effective status counts and a separate overdue count. `by_type` gives the item, effective status and overdue counts for each of `Project`, `Epic`, `Task` and `Milestone`, including empty types. |
| `findings` | Rule, severity, message and source. Sorted by file, line, rule, severity and message. |

Sources use plan-relative slash-separated paths and one-based line numbers.
Items use the key within the plan and the qualified ID `plan-id/key`. Item
references remain local keys. The item carries its declared and effective
status, its resolved primary repository, additional repositories, owners,
routing, confidence, wave, deadlines and history, and the original Markdown
body. Absent scalar values are null and absent collections are empty. Opaque
engine bindings are copied as TOML values represented in JSON. Named times
retain their written RFC 3339 offset. A tracked milestone takes its deadline,
move history, status, and proof from its task. `evidence` classifies the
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
  baselines. It compares effective deadlines and move histories on both
  sides, including the deadline of the task a milestone used to track.
  Starting, switching or ending tracking requires an appended move when
  the effective date changes. Unreadable baseline paths and required
  fields produce findings while comparisons of readable data continue.
  A plain directory works without Git installed. A Git checkout without
  Git, or a shallow checkout missing a required revision, produces a
  history finding.
- `plan::validate::repos::check` checks repository spelling even for a
  local-only plan and accepts two or more slash-separated components. To validate against pinned organization configs, add a
  `[configs]` table to `PLAN.md` mapping each organization to a relative
  `taskrock.toml` file committed alongside that plan. With pins present,
  every declared repository must appear in its organization's project config.
- `plan::parse::engine::Table::field` defines the keys for each engine table.
  Engine namespace names are open. Each engine accepts `issue`, `milestone`,
  `pulls` and `base`. A reference accepts scalar `id`, `number`, `url`
  and `repo` fields. An issue uses one reference, pulls use an array, and a
  milestone can use one reference or an array of repository-scoped
  references. A projection base accepts scalar `title`, `body`, `type`,
  `parent`, `repo`, `milestone`, `status`, `deadline`, `size`, `project`
  and the eight builder and reviewer routing fields. Its `blocked_by` and
  `repos` fields are scalar arrays. `plan::parse::engine::check` reports
  unsupported keys at their TOML source lines.
- `plan::validate::head` requires checked acceptance boxes for declared
  completion and rejects observations later than the evaluation time.
  `plan::graph::derive::state` requires a hold, a declared prerequisite or a
  tracked task for a declared blocked status. Effective status follows
  the remaining prerequisites, hold and tracked task. `plan::graph::blockers`
  rejects a prerequisite on the member's own milestone.
- `plan::schema::read` requires schema-shaped fences under `## Schemas`.
  `plan::schema::part` requires nonempty schema sides. Schema sides carry
  `provenance: "declared"`. A `base` reference is
  retained as written for later verification. `plan::schema::valid_base`
  uses the same `plan::validate::repos::repository` spelling check as
  item repository scope.
