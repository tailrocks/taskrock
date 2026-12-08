+++
key = "T-SKILL"
title = "`taskrock-plan`: the large-plan path, the review loop and the approval gate"
type = "Task"
repo = "tailrocks/taskrock-plugins"
parent = "E-SKILL"
blocked_by = ["T-TAG70", "T-RVE2E", "T-OPRUN", "T-LAUNCH"]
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
  4. Waves are ordered: `wave = <n>` on each `[[milestones]]` of `plan.toml`, or on each Task, Bug and Feature when one milestone holds several waves (the issue's own `wave` wins). A blocker must not sit in a later wave. A blocker that is not real is deleted, with the reason in the Decisions of the task.
  5. Check loop: run `taskrock check <draft> --config <owner>=<file> --json` for each organization (repeat `--config`) until `ok` and `complete`.
  6. Review loop: run `bunx taskrock-review@github:tailrocks/taskrock#<sha> <draft>` and tell the owner the URL it prints. Read `<draft>/.review/marks.json` (the `marks` and the `asks`). For each `change` or `question`, edit the files, rerun the checks, and answer in `<draft>/.review/replies.json` (`{"schema": 1, "replies": {"<key>": {"to": <updated of the mark>, "text": "...", "at": "<UTC ISO 8601>"}}}`); an edited issue goes out of date by its hash and the owner sees what changed. Never write the marks file yourself. Repeat until the review page says `Review complete`.
  7. Gate: a dry run needs only `--marks`. The control for a real apply is the owner's approval of the workflow run on GitHub (step 8); the signed receipt is a second layer and a mistake guard. For an organization whose config sets `require_receipt = true` the owner uses `Confirm and create` in the app and approves the 1Password prompt; never try to create the receipt or read the key. `--config` never supplies the receipt rules: they come from the organization's config on GitHub.
  8. Apply, after the owner has used `Confirm and create`: commit and push the planning branch, then run `bun <skill folder>/scripts/dispatch.ts <draft> --marks <draft>/.review/marks.json --max-create <n> --allow-owner <owner>...` (`<n>` is the budget that the review page printed for this plan: at most 450, GitHub's 500 content writes an hour less a margin, and less when the plan needs fewer writes; `--allow-owner` names every owner the plan writes to, the owner of `plan.toml`'s repository included; add `--config <owner>=<file>` for each organization). The script dry-runs with the login you have, prints the whole plan digest, and starts the workflow `taskrock-apply` of the gate repository `ChainArgos/taskrock-gate` for the pushed commit (the launcher starts the run, because no session holds a dispatch key). The workflow ignores the marks and the journal of your commit and writes its own from the signed receipt; a commit that carries a journal is refused. The workflow waits for the owner to approve the deployment on GitHub. The GitHub credential that creates issues exists only inside that run: you never hold, read, copy or try to get it, and the workflow runs a `taskrock` release pinned by SHA-256, never a build of `main`. If `GH_TOKEN` or `GITHUB_TOKEN` is set, stop and tell the owner. When the run ends, run `bun <skill folder>/scripts/dispatch.ts collect <run id> <draft>`: it downloads the journal and the result file into a folder next to the draft for you to read; commit nothing of it. On exit code 10 the run stopped on its budget or on a GitHub rate limit; wait for the time that it printed (about an hour when it printed none) and run `dispatch.ts <draft> ... --resume-run <run id>` again, with the same commit; the owner approves each run and compares the journal hash in its summary with the one of the run it resumes. In Claude Code, schedule the rerun with a loop or a monitor and not a manual sleep. It converges: the same command never creates an issue twice.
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
- [ ] `F=plugins/taskrock/skills/taskrock-plan/SKILL.md; test -s "$F" && test "$(for w in max-create journal marks replies.json require_receipt allow-owner 'dispatch.ts' 'collect' 'taskrock-apply' 'exit code 10' 'plans/<id>' 'taskrock-review@github:tailrocks/taskrock#'; do grep -c -- "$w" "$F"; done | grep -c '^0$')" -eq 0` exits 0 (the file exists and every term is in the skill), and `grep -c 'o[p] run\|biom[e]tric\|apply\.t[s]' "$F"` prints `0`
- [ ] `cat VERSION` prints `0.7.0`, and `grep -c 'taskrock 0.7.' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `1` or more
- [ ] `A="$(grep -oE 'taskrock#[0-9a-f]{40}' plugins/taskrock/skills/taskrock-plan/SKILL.md | sort -u | sed 's/.*#//')"; B="$(git ls-remote https://github.com/tailrocks/taskrock 'refs/tags/v0.7.0^{}' | cut -f1)"; test -n "$A" && test "$A" = "$B"` exits 0 (the one SHA in the skill is the commit of the tag), and `grep -c 'taskrock#v0' plugins/taskrock/skills/taskrock-plan/SKILL.md` prints `0`
- [ ] `D=$(mktemp -d) && (cd "$D" && bunx taskrock-review@github:tailrocks/taskrock#$(git ls-remote https://github.com/tailrocks/taskrock 'refs/tags/v0.7.0^{}' | cut -f1) 2>&1 | head -1); rm -rf "$D"` prints a line that starts with `usage: taskrock-review` (the command of the skill runs from a folder with nothing installed)

## Out of scope

- Other skills.
- Schema files and lineage (the task of release 0.8.0).
- Releasing the plugin to a marketplace: the merge of the pull request is the release.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = ["github-issues:write"]
owner_login = false
admin_scope = false
risk = ["ci-trust"]
```
