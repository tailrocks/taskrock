+++
key = "T-NAME19"
title = "Name the 19 plan folders and the executive words"
type = "Task"
parent = "E-MIGRATE"
milestone = "v0.7.0"
agent = "tailrocks-architect"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "medium"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

One comment on this issue lists where the 19 plan folders of the ChainArgos roadmap are, and where the executive words of the roadmap (the hand-written headline, problem, order and why, risks and year end) are. The task `Convert the ChainArgos roadmap into one draft` reads that comment as its input and waits for this task, so it never starts on a guess.

## Decisions already made

- Why: the conversion is the first thing that reads files outside this repository, and until now its input was "the first comment of this issue, written by a planner in another session", which no task owned. `taskrock-goal` therefore saw the conversion as ready the moment its other blockers closed.
- The comment is written in this form, so a script and a reader can check it:
  - the first line is `Plan folders`;
  - then 19 lines of the form `<n>. <ChainArgos repository>:<folder path>` (for example `3. ChainArgos/infrastructure:plans/03-x`), in plan order, each a folder of the planning branch that holds the `plan.toml`-less plan files of that plan;
  - then one line `Executive words: <ChainArgos repository>:<file path>`, the file that holds the headline, the problem, the order, the risks and the year-end sentence;
  - then one line `Waves: <ChainArgos repository>:<file path>`, the file `waves.json` that gives the wave (`W0` to `W6`) of every task by `<plan folder>/<key>` (the file that the roadmap schedule reads), which the conversion reads to write the `wave` of every task (R5-D21) and to refuse a blocker that sits in a later wave (the milestone titles stay as they are, R5-D15);
  - then one line `Branch: <name>`, the planning branch the folders are on.
- The planner (an agent that was in the ChainArgos roadmap session, or an agent that reads the planning repository) finds the folders by listing the planning repository; it writes nothing into any ChainArgos repository and creates no issue other than this comment.
- If fewer than 19 folders exist, or the executive words file does not exist, give the task back with the list of what was found, and do not write the comment.

## Steps

1. List the planning repository of ChainArgos and find the plan folders and the file of the executive words.
2. Write the comment in the form above.
3. Run the Done when commands.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/comments --paginate --jq '.[].body' | grep -c '^[0-9]\+\. [A-Za-z0-9._-]\+/[A-Za-z0-9._-]\+:'` prints `19`
- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/comments --paginate --jq '.[].body' | grep -c '^Executive words: '` prints `1`
- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/comments --paginate --jq '.[].body' | grep -c '^Waves: '` prints `1`
- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/comments --paginate --jq '.[].body' | grep '^[0-9]\+\. ' | sed 's/^[0-9]*\. //' | while IFS=: read -r repo path; do gh api "repos/$repo/contents/$path" --jq 'type' | grep -qx dir || echo "missing $repo:$path"; done` prints nothing (every named folder exists on GitHub)

## Out of scope

- Reading or converting the plans (the next task).
- Copying any plan text into this repository.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = ["github-issues:write"]
owner_login = false
admin_scope = false
risk = ["external-write"]
```
