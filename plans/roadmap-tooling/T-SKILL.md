+++
key = "T-SKILL"
title = "`taskrock-plan`: the large-plan path, the review loop and the approval gate"
type = "Task"
repo = "tailrocks/taskrock-plugins"
parent = "E-SKILL"
blocked_by = ["T-TAG70", "T-RVE2E", "T-OPRUN"]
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

The skill `taskrock-plan` tells an agent how to plan a large roadmap: write the draft on a planning branch, fan out one subagent for each epic, size the tasks, review the draft in the local app, answer the owner's questions in `replies.json`, pass the approval gate, and apply with a budget, a journal and a resume. The plugin version and the required tool version are 0.7.0.

## Decisions already made

- Files of `tailrocks/taskrock-plugins`: `plugins/taskrock/skills/taskrock-plan/SKILL.md`, `VERSION`, the seven manifests that `scripts/check.py` lists (`.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json` and the five `plugin.json` files), `CHANGELOG.md`, `mise.toml` and `mise.lock`, `docs/installation.md` when it names a tool version, and the generated `.github/workflows/ci.yml` and `.velnor/rust-metadata.json` when `mise run workflows` changes them. No other skill changes.
- Version: `VERSION` and every manifest become `0.7.0`. `mise.toml` and `mise.lock` raise the `taskrock` entry to the tag `v0.7.0` exactly as the commit that raised it to 0.5.2 did (`git log -p -1 -- mise.toml`). Then run `mise run workflows`.
- `SKILL.md`, "Before you start" and step 0: the tool is version `0.7.` (`It must print taskrock 0.7. followed by a patch number`). The first section of the skill says that a large plan needs `bun`, and that `bunx taskrock-review@github:tailrocks/taskrock#<sha> <draft folder>` runs the review app (written exactly so everywhere in the skill), where `<sha>` is written literally as the 40 hexadecimal characters of the commit that the tag `v0.7.0` points to (`git ls-remote https://github.com/tailrocks/taskrock 'refs/tags/v0.7.0^{}'`): a tag can be moved by whoever can push it, a commit cannot.
- `SKILL.md` gets a section `Large plans` after step 6, that applies when the plan has more than about 40 issues. The small-plan path stays as it is. The section says, in this order:
  1. Write the draft in a durable place: a branch `plans/<id>` of the owner's planning repository, never a scratch folder. Commit as you go, and commit `<draft>/.review/marks.json` too: it is the approval record. Delete the branch in the same session after `taskrock apply` ends with exit code 0.
  2. Fan out writers: one subagent for each epic subfolder, with disjoint files. Each writes full prose tasks from the conversation and the code, never from a table row. Subfolders are free-form grouping: `taskrock check` reads the draft recursively and skips folders that start with `.` or `_`. One key space: when plans were drafted separately, prefix every key with the plan id; a cross-plan blocker is an ordinary key.
  3. Initiatives have `Outcome`, `Why` and `Risks`; the review app builds its executive view from them and from the Epics' Outcomes. Words that do not fit go into `_shared/story.md` (`## Headline`, `## Problem`, `## Order and why`, `## Year end`). Size every Task and Bug (`size`: `XS`, `S`, `M`, `L`, `XL`) and write `_shared/estimate.toml`; the timeline is computed from them and labelled an estimate.
  4. Waves are ordered milestones: `wave = <n>` on each `[[milestones]]` of `plan.toml`. A blocker must not sit in a later wave. A blocker that is not real is deleted, with the reason in the Decisions of the task.
  5. Check loop: run `taskrock check <draft> --config <owner>=<file> --json` for each organization (repeat `--config`) until `ok` and `complete`.
  6. Review loop: run `bunx taskrock-review@github:tailrocks/taskrock#<sha> <draft>` and tell the owner the URL it prints. Read `<draft>/.review/marks.json` (the `marks` and the `asks`). For each `change` or `question`, edit the files, rerun the checks, and answer in `<draft>/.review/replies.json` (`{"schema": 1, "replies": {"<key>": {"to": <updated of the mark>, "text": "...", "at": "<UTC ISO 8601>"}}}`); an edited issue goes out of date by its hash and the owner sees what changed. Never write the marks file yourself. Repeat until the review page says `Ready to apply`.
  7. Gate: a dry run needs only `--marks`. The control for a real apply is the credential (step 8); the signed receipt is a second layer and a mistake guard. For an organization whose config sets `require_receipt = true` the owner uses `Confirm and create` in the app and unlocks 1Password with a biometric; never try to create the receipt or read the key. `--config` never supplies the receipt rules: they come from the organization's config on GitHub.
  8. Apply, after the owner has used `Confirm and create`: `bun <skill folder>/scripts/apply.ts <draft> --marks <draft>/.review/marks.json --journal <draft>/.review/apply.jsonl --result <draft>/.review/applied.json --max-create <n> --allow-owner <owner>...` (`<n>` is the budget that the review page printed for this plan: at most 450, GitHub's 500 content writes an hour less a margin, and less when the plan needs fewer writes; `--allow-owner` names every owner the plan writes to, the owner of `plan.toml`'s repository included; add `--config <owner>=<file>` for each organization). The script dry-runs with the login you have, prints the first 8 characters of the plan digest, and then runs `taskrock apply` inside `op run --env-file`, where 1Password asks the owner for the biometric: the GitHub credential that creates issues is never in your environment, and you never read it, copy it or try to get it. If `GH_TOKEN` or `GITHUB_TOKEN` is set, stop and tell the owner. Use the tagged release (`taskrock --version` prints `taskrock 0.7.`), never a build of `main`. On exit code 10 the run stopped on its budget or on a GitHub rate limit; wait for the time that it printed (about an hour when it printed none) and run the same command again (each run asks for the biometric again). In Claude Code, schedule the rerun with a loop or a monitor and not a manual sleep. It converges: the same command never creates an issue twice.
  9. Delete the planning branch when `apply` ends with exit code 0.
- The description of the skill, its "Completion checks" and its step 9 name the new flags (`--marks`, `--journal`, `--max-create`, `--config`, `--allow-owner`) and exit code 10.
- `CHANGELOG.md`: heading `## 0.7.0` above `## 0.5.2` with one bullet for the `taskrock-plan` change.
- The rule of `scripts/check.py` that each `taskrock <command>` named in a skill exists in the released tool must pass: every command the new text names is `check`, `apply`, `edit`, `template`, `setup`, `ready`, `claim`, `release` or `pr`, and `taskrock-review` is written only as `bunx taskrock-review@github:tailrocks/taskrock#<sha>` with the 40-character commit of the tag.

## Steps

1. Read the commit that raised the tool to 0.5.2 (`git log -p -1 -- mise.toml VERSION`) for the files to touch.
2. Write the `Large plans` section and the other edits of `SKILL.md`.
3. Bump `VERSION`, the manifests, `CHANGELOG.md`, `mise.toml` and `mise.lock`.
4. Run `mise run workflows`.
5. Run `mise run check`.
6. Run the Done when commands.

## Done when

- [ ] `mise run check` exits 0 and prints `OK`
- [ ] `grep -c 'Large plans' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `1`
- [ ] `for w in max-create journal marks replies.json require_receipt allow-owner 'op run' 'apply.ts' 'exit code 10' 'plans/<id>' 'taskrock-review@github:tailrocks/taskrock#'; do grep -c -- "$w" plugins/taskrock/skills/taskrock-plan/SKILL.md; done | grep -c '^0$'` prints `0` (every term is in the skill)
- [ ] `cat VERSION` prints `0.7.0`, and `grep -c 'taskrock 0.7.' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `1` or more
- [ ] `test "$(grep -oE 'taskrock#[0-9a-f]{40}' plugins/taskrock/skills/taskrock-plan/SKILL.md | sort -u | sed 's/.*#//')" = "$(git ls-remote https://github.com/tailrocks/taskrock 'refs/tags/v0.7.0^{}' | cut -f1)"` exits 0 (the one SHA in the skill is the commit of the tag), and `grep -c 'taskrock#v0' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `0`
- [ ] `D=$(mktemp -d) && (cd "$D" && bunx taskrock-review@github:tailrocks/taskrock#$(git ls-remote https://github.com/tailrocks/taskrock 'refs/tags/v0.7.0^{}' | cut -f1) 2>&1 | head -1); rm -rf "$D"` prints a line that starts with `usage: taskrock-review` (the command of the skill runs from a folder with nothing installed)

## Out of scope

- Other skills.
- Schema files and lineage (the task of release 0.8.0).
- Releasing the plugin to a marketplace: the merge of the pull request is the release.
