+++
key = "T-PV5"
title = "`taskrock-review check`: the SQL, proto and GraphQL results and the first three rules"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV4"]
milestone = "v0.8.0"
agent = "tailrocks-frontend-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

`taskrock-review check <draft> --json` loads the draft, runs the adapters, and prints the findings of the tools and of the rules `fk-resolves`, `fk-indexed` and `rls-policy`. It exits 0 when no finding is an error, 1 when one is, 2 for a wrong argument and 3 for a refusal, the same codes as `taskrock check` (the core reserves 3 for `Refused`); its findings are the findings of `check --json` (`{file, key, rule, severity, message}`) with the optional key `artefact` for the schema object that the finding is about, not a second findings type.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- CLI, `src/cli.ts` gets subcommands: `taskrock-review <draft>` (serve, as before), `taskrock-review check <draft> [--json]` and `taskrock-review --version`. Wrong arguments print the usage line and exit 2.
- `src/preview/load.ts`: `export async function loadPreview(folder: string, options: { run: Runner; signal: AbortSignal }): Promise<Preview>` reads `taskrock check --json` through the runner, reads every file of `<folder>/_shared`, runs `parsePostgres` for each directory under `sql/` (the database name is the directory name), `readClickhouse`, `buildProto` (with `against` from `review.toml`), `composeGraphql`, the lineage parsers and `buildPreview`, and returns the `Preview` with every finding of the adapters and of the rules. The adapters do all the I/O; the rules are pure.
- `src/rules/index.ts`: `export type Rule = (preview: Preview, report: Report, config: ReviewConfig) => readonly Finding[]` and `export const RULES: readonly { id: string; rule: Rule }[]`. `runRules` concatenates their findings sorted by file, then rule, then message.
- Rules in `src/rules/fk.ts` and `src/rules/rls.ts`:
  - `fk-resolves` (error): the referenced table and columns of a foreign key exist in the same database and each pair of column types is equal. Message `foreign key <table>(<cols>) references <ref>(<cols>): <reason>`.
  - `fk-indexed` (warning): a foreign key whose columns are not the leading columns of the primary key or of some index. Message `foreign key <table>(<cols>) has no index that starts with these columns`.
  - `rls-policy` (error): a table with row-level security enabled and no policy; a policy on a table without row-level security; and, only when `review.toml` has `[rules] tenant_column`, a table that has that column and no row-level security.
- Output of `check --json`: `{ "schema": 1, "ok": <no error finding>, "findings": [ { "file", "key", "artefact", "rule", "severity", "message" } ] }`, pretty printed. Without `--json` it prints one line `<file>: <rule>: <message>` for each finding and `OK` or `<n> errors`.
- The tool findings of the adapters keep the rule ids of their tasks: `sql-parses`, `ch-not-validated`, `ch-unsupported`, `proto-compiles`, `proto-lint`, `proto-breaking`, `proto-breaking-skipped`, `sdl-valid`.
- Tests, in `test/rules-fk.test.ts`, `test/rules-rls.test.ts` and `test/check-cli.test.ts`: each rule with one passing and one failing case, where the failing case is `fixtures/preview` copied to a temp folder and edited (the foreign key column renamed; the types made different; the index removed; the policy removed; a policy on a table without RLS; the `tenant_column` setting on a table without RLS); `fk-indexed` is a warning and does not change the exit code; the CLI on `fixtures/preview` exits 0 and prints `"ok": true`; on a copy with a broken foreign key exits 3 and the JSON names the rule; a copy with a SQL syntax error exits 3 with `sql-parses`; missing `buf` prints the error finding `proto-compiles` that says `buf is not on PATH`.

## Steps

1. Write the tests.
2. Write `load.ts` and `rules/index.ts`.
3. Write `fk.ts` and `rls.ts`.
4. Add the subcommands to `cli.ts`.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: compare column names only; drop the opt-in of `tenant_column`; exit 0 on an error; exit 3 on a finding.

## Done when

- [ ] `mise exec -- bun run check` exits 0
- [ ] `mise exec -- bun src/cli.ts check fixtures/preview --json | jq -e '.schema == 1 and .ok'` exits 0
- [ ] `D=$(mktemp -d) && cp -R fixtures/preview "$D/p" && sed -i.bak 's/references tenant(id)/references tenant(nope)/' "$D/p/_shared/sql/identity/V002__session.sql" && mise exec -- bun src/cli.ts check "$D/p" --json | jq -e '[.findings[] | select(.rule == "fk-resolves")] | length == 1'; S=$?; rm -rf "$D"; exit $S` exits 0, and the same `check` without `| jq` exits 3
- [ ] `bun src/cli.ts check` exits 2
- [ ] `bun test test/check-cli.test.ts` exits 0 and its summary has no `fail` (it holds `check_exit_codes`: 0 for `fixtures/preview`, 1 for the copy with a finding, 2 for no argument, 3 for a folder that is refused)

## Out of scope

- The rules 4 to 8 (the next task).
- Rendering.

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
