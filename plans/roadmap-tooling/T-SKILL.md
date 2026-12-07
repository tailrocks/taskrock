+++
key = "T-SKILL"
title = "`taskrock-plan`: the large-plan path, schema files and the review loop"
type = "Task"
repo = "tailrocks/taskrock-plugins"
parent = "E-SKILL"
blocked_by = ["O-TAG70", "T-PV15"]
milestone = "v0.7.0"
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

The skill `taskrock-plan` tells an agent how to plan a large roadmap: write the draft on a planning branch, fan out one subagent for each epic, write schema files and lineage, size the tasks, review the draft in the local app, and apply it with the marks gate and a resumable budget. The plugin version and the required tool version are 0.7.0.

## Decisions already made

- Files of `tailrocks/taskrock-plugins`: `plugins/taskrock/skills/taskrock-plan/SKILL.md`, `VERSION`, the seven manifests that `scripts/check.py` lists (`.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` and the five `plugin.json` files), `CHANGELOG.md`, `mise.toml` and `mise.lock`, `docs/installation.md` when it names a tool version, and the generated `.github/workflows/ci.yml` and `.velnor/rust-metadata.json` when `mise run workflows` changes them. No other skill changes.
- Version: `VERSION` and every manifest become `0.7.0`. `mise.toml` and `mise.lock` raise the `taskrock` entry to the tag `v0.7.0` exactly as the commit that raised it to 0.5.2 did (`git log -p -1 -- mise.toml`). Then run `mise run workflows`.
- `SKILL.md`, "Before you start" and step 0: the tool is version `0.7.` (`It must print taskrock 0.7. followed by a patch number`). The first section of the skill says that a large plan needs `bun` and `buf` (and `clickhouse` when it has ClickHouse files), and that `bunx github:tailrocks/taskrock-review` runs the review app.
- `SKILL.md` gets a section `Large plans` after step 6, that applies when the plan has more than about 40 issues. The small-plan path stays as it is. The section says, in this order:
  1. Write the draft in a durable place: a branch `plans/<id>` of the owner's planning repository, never a scratch folder. Commit as you go. Delete the branch in the same session after `taskrock apply` ends with exit code 0.
  2. Fan out writers: one subagent for each epic subfolder, with disjoint files. Each writes full prose tasks from the conversation and the code, never from a table row. Subfolders are free-form grouping: `taskrock check` reads the draft recursively and skips folders that start with `.` or `_`.
  3. Schemas: write real files in `_shared/`, in the layout of their target repository (`sql/<database>/V<nnn>__<name>.sql`, `sql/<database>/V<nnn>__<name>.ch.sql` for ClickHouse, `proto/buf.yaml` and the `.proto` files, `graphql/base.graphql` and fragments). Never extract schemas from prose. A task names the files it creates in `builds` (`<path>` or `<path>#<symbol>`) and embeds them with a block whose first line is three backticks and `taskrock-embed` and whose one line is the path (whole file) or `<path>#<heading>` (one section of a Markdown file). Write the lineage in `_shared/services/<service>.toml`, `_shared/sources.toml`, the sizes in `size` of each Task or Bug (`XS`, `S`, `M`, `L`, `XL`), and the lanes, hours and waits in `_shared/estimate.toml`.
  4. Waves are ordered milestones: `wave = <n>` on each `[[milestones]]` of `plan.toml`. A blocker must not sit in a later wave. A blocker that is not real is deleted, with the reason in the Decisions of the task.
  5. Check loop: run `taskrock check <draft> --config <owner>=<file> --json` for each organization (repeat `--config`) until `ok`, then `bunx github:tailrocks/taskrock-review check <draft> --json` until it exits 0.
  6. Review loop: run `bunx github:tailrocks/taskrock-review <draft>` and tell the owner the URL it prints. Read `<draft>/.review/marks.json`. For each mark `change` or `question`, edit the files, answer the question in the issue text or in the conversation, and rerun the checks; an edited issue goes stale by its hash. Repeat until every issue is approved.
  7. Apply: `taskrock apply <draft> --marks <draft>/.review/marks.json --max-create 450` (add `--config <owner>=<file>` for each organization). On exit code 10 the run stopped on its budget or on a GitHub rate limit; wait for the time that it printed (about an hour when it printed none) and run the same command again. In Claude Code, schedule the rerun with a loop or a monitor and not a manual sleep. It converges: the same command never creates an issue twice.
  8. Delete the planning branch when `apply` ends with exit code 0.
- The description of the skill, its "Completion checks" and its step 9 name the new flags (`--marks`, `--max-create`, `--config`) and exit code 10.
- `CHANGELOG.md`: heading `## 0.7.0` above `## 0.5.2` with one bullet for the `taskrock-plan` change.
- The rule of `scripts/check.py` that each `taskrock <command>` named in a skill exists in the released tool must pass: every command the new text names is `check`, `apply`, `edit`, `template`, `setup`, `ready`, `claim`, `release` or `pr`, and `taskrock-review` is written only as `bunx github:tailrocks/taskrock-review`.

## Steps

1. Read the commit that raised the tool to 0.5.2 (`git log -p -1 -- mise.toml VERSION`) for the files to touch.
2. Write the `Large plans` section and the other edits of `SKILL.md`.
3. Bump `VERSION`, the manifests, `CHANGELOG.md`, `mise.toml` and `mise.lock`.
4. Run `mise run workflows`.
5. Run `mise run check`.
6. Run the dry run of the Done when commands.

## Done when

- [ ] `mise run check` exits 0 and prints `OK`
- [ ] `grep -c 'Large plans' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `1`
- [ ] `for w in max-create marks taskrock-review 'exit code 10' 'plans/<id>' estimate.toml taskrock-embed; do grep -c -- "$w" plugins/taskrock/skills/taskrock-plan/SKILL.md; done | grep -c '^0$'` prints `0` (every term is in the skill)
- [ ] `cat VERSION` prints `0.7.0`, and `grep -c 'taskrock 0.7.' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `1` or more
- [ ] `D=$(mktemp -d) && git clone --quiet https://github.com/tailrocks/taskrock-review "$D/r" && taskrock check "$D/r/fixtures/preview" --json | jq -e .ok > /dev/null && bunx github:tailrocks/taskrock-review check "$D/r/fixtures/preview" --json | jq -e .ok; S=$?; rm -rf "$D"; exit $S` exits 0 (the commands of the skill run on the fixture draft)

## Out of scope

- Other skills.
- Releasing the plugin to a marketplace: the merge of the pull request is the release.
