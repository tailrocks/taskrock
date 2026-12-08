+++
key = "T-PV2"
title = "The proto adapter: buf build, lint and breaking changes"
type = "Task"
parent = "E-PREVIEW"
blocked_by = ["T-PV1"]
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

`buildProto` compiles the `.proto` files of `_shared/proto` with `buf`, turns the descriptor set into RPC and message artefacts with their comments, and reports lint and breaking-change results as findings. A `buf` child process is aborted when the build is cancelled.

## Decisions already made

- Package root: `packages/taskrock-review/` of `tailrocks/taskrock`. Every relative path below is relative to it and every command runs in it. `taskrock` means the binary of this checkout: run `cargo build --locked -p taskrock` once at the repository root and put `<repository root>/target/debug` first on `PATH`. The tests find the binary through `test/helpers/taskrock.ts`, and the environment variable `TASKROCK_BIN` overrides its path.
- Tool: `buf`, pinned in `mise.toml` as `"aqua:bufbuild/buf" = "1.50.0"` (use the newest version that `mise ls-remote aqua:bufbuild/buf` lists when this one is not there). `mise.lock` pins it. The CI installs the tools of `mise.toml`, so the test `review_package` of the Cargo workspace runs with it; do not add a workflow step.
- `src/adapters/proto.ts`: `export async function buildProto(dir: string, options: { against: string | null; run: Runner; signal: AbortSignal }): Promise<{ rpcs: RpcArtefact[]; messages: MessageArtefact[]; findings: Finding[] }>`. `dir` is `<draft>/_shared/proto` (it holds `buf.yaml`). It runs, in this order, through `run` (the `Runner` of `src/model/runner.ts`, whose real implementation passes `signal` to `Bun.spawn` and kills the child on abort):
  - `buf build <dir> -o -#format=json` (the descriptor set as JSON; the comments need the source info, which it keeps). A non-zero exit gives the finding `proto-compiles` (error) with the first lines of standard error, and the function returns no artefacts.
  - `buf lint <dir>`: each line `path:line:col:message` becomes a `proto-lint` finding (error), with `file` set to the path under `_shared`.
  - `buf breaking <dir> --against <against>` only when `against` is not null; each line becomes a `proto-breaking` finding (error). When it is null, one finding `proto-breaking-skipped` (warning) `no [proto] against in review.toml: breaking changes not checked`.
- The descriptor set is parsed with zod (`FileDescriptorSet`): services, methods (name, input and output type, `clientStreaming`, `serverStreaming`), messages (fields with number, name, type name, label and json name; nested messages), enums, and the leading comments from `sourceCodeInfo`. A method id is `rpc:<package>.<Service>/<Method>`, a message id is `msg:<package>.<Message>`. The `buf.validate` field options are kept as raw JSON on the field (`rules`).
- Fixture: `fixtures/preview/_shared/proto/buf.yaml` (`version: v2`, `modules: [{path: .}]`, deps: `buf.build/bufbuild/protovalidate`), and `proto/chainargos/identity/v1/session.proto` with `package chainargos.identity.v1;`, a `SessionService` with `CreateSession` (unary) and `CheckSession` (unary), their request and response messages with comments, one `buf.validate` rule, and an enum `ErrorReason`. The draft's tasks now name `builds = [..."proto/chainargos/identity/v1/session.proto#SessionService.CreateSession"]`).
- Test helper `test/tools.ts`: `requireTool(name)` throws `<name> is not on PATH` when `CI` is set and returns false when it is not, in which case the test is marked skipped with that reason in its title; a skipped test is never silent.
- Tests, in `test/proto.test.ts`: the fixture gives two RPCs and their messages, the comment of `CreateSession` as `doc`, `streaming` `unary`, the `rules` of a field; a copy with a syntax error gives `proto-compiles` and no artefacts; a copy with a lint violation (a service name not ending in `Service`) gives `proto-lint` with the line; `against: null` gives the warning; with a fake `Runner` that never ends and an `AbortController` that aborts after 50 ms, `buildProto` rejects with an `AbortError` within 500 ms, and the real runner leaves no child process (spawn `sleep 30` through the real runner, abort, and assert with `process.kill(pid, 0)` that the pid is gone).

## Steps

1. Add `buf` to `mise.toml` and `mise.lock`.
2. Write the fixture and the tests.
3. Write the zod schema of the descriptor set.
4. Write `buildProto` and the real runner's abort.
5. Run the Done when commands.
6. List in the pull request each mutation and the test it turned red: ignore the exit code of `buf build`; skip the abort; drop the comments.

## Done when

- [ ] `bun run check` exits 0 with `buf` installed (`mise exec -- bun run check`)
- [ ] `mise exec -- bun test test/proto.test.ts` exits 0 and its summary has no `fail` and no skipped test
- [ ] `mise exec -- buf build fixtures/preview/_shared/proto` exits 0 with no output
- [ ] `gh run list -R tailrocks/taskrock --workflow ci.yml --branch feat/issue-<number of this issue> --limit 1 --json conclusion --jq '.[0].conclusion'` prints `success`

## Out of scope

- GraphQL, lineage and rules.
- Generating code from the proto files.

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
