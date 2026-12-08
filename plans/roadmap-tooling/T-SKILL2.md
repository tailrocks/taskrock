+++
key = "T-SKILL2"
title = "`taskrock-plan`: schema files, lineage and `taskrock-review check`"
type = "Task"
repo = "tailrocks/taskrock-plugins"
parent = "E-PREVIEW"
blocked_by = ["T-TAG80", "T-SKILL"]
milestone = "v0.8.0"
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

The skill `taskrock-plan` has the schema-file path of 0.8.0: real files in `_shared/`, `builds`, `taskrock-embed`, lineage files, and `taskrock-review check` in the check loop. The plugin version and the required tool version are 0.8.0.

## Decisions already made

- Same files and procedure as the task `taskrock-plan: the large-plan path, the review loop and the approval gate`: `VERSION`, the seven manifests, `CHANGELOG.md` (heading `## 0.8.0`), `mise.toml`, `mise.lock`, then `mise run workflows`; the required tool is `0.8.`.
- In the section `Large plans`, after the sizes item, add: schemas are real files in `_shared/` in the layout of their target repository (`sql/<database>/V<nnn>__<name>.sql`, `sql/<database>/V<nnn>__<name>.ch.sql` for ClickHouse, `proto/buf.yaml` and the `.proto` files, `graphql/base.graphql` and fragments), never extracted from prose; a task names the files it creates in `builds` (`<path>` or `<path>#<symbol>`) and embeds them with a `taskrock-embed` block (a line with three backticks and `taskrock-embed`, one line with the path or `<path>#<heading>`, three backticks); the lineage is `_shared/services/<service>.toml` and `_shared/sources.toml`; the large plan needs `buf` (and `clickhouse` when it has ClickHouse files).
- In the check loop add a step: run `taskrock-review check <draft> --json` (written `bunx taskrock-review@github:tailrocks/taskrock#<commit> check <draft> --json`, where `<commit>` is the 40 hexadecimal characters of the commit that the tag `v0.8.0` points to) until it exits 0; a missing validator is a visible warning, never a pass.
- Every other occurrence of the review command in the skill changes to the 40-character commit of the tag `v0.8.0`; a tag is never written, because it can be moved.

## Steps

1. Read the commit of the previous task for the files to touch.
2. Edit `SKILL.md`, the version files, `CHANGELOG.md`, `mise.toml` and `mise.lock`.
3. Run `mise run workflows` and `mise run check`.
4. Run the Done when commands.

## Done when

- [ ] `mise run check` exits 0 and prints `OK`
- [ ] `F=plugins/taskrock/skills/taskrock-plan/SKILL.md; test -s "$F" && test "$(for w in taskrock-embed builds lineage 'taskrock-review@github:tailrocks/taskrock#' buf; do grep -c -- "$w" "$F"; done | grep -c '^0$')" -eq 0` exits 0 (the file exists and every term is in it)
- [ ] `cat VERSION` prints `0.8.0`
- [ ] `A="$(grep -oE 'taskrock#[0-9a-f]{40}' plugins/taskrock/skills/taskrock-plan/SKILL.md | sort -u | sed 's/.*#//')"; B="$(git ls-remote https://github.com/tailrocks/taskrock 'refs/tags/v0.8.0^{}' | cut -f1)"; test -n "$A" && test "$A" = "$B"` exits 0 (the skill pins the commit of the 0.8.0 tag, and only that one)

## Out of scope

- Other skills and any change to the review loop text beyond the tag.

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
