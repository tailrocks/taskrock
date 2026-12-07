+++
key = "O-REPO"
title = "Create the repository tailrocks/taskrock-review with its first commit"
type = "Task"
parent = "E-REVIEW"
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The public repository `tailrocks/taskrock-review` exists on GitHub, with squash merges only, branches deleted on merge, and a first commit on `main` that holds the starting source of the review app.

## Question

Please create the repository and push its first commit. The owner creates repositories, so no agent can do it.

1. Create it with a license: `gh repo create tailrocks/taskrock-review --public --license apache-2.0 --description "A local review app for taskrock plan drafts" --clone`.
2. Make the merge settings match the other repositories: `gh repo edit tailrocks/taskrock-review --enable-squash-merge --enable-merge-commit=false --enable-rebase-merge=false --delete-branch-on-merge`.
3. Copy the starting source into the clone, with no `node_modules` and no screenshots: the 35 files of the folder `plans/roadmap-tooling/_assets/review-page/` of the branch `plan/roadmap-tooling` of the local clone `/private/tmp/claude-501/-Users-donbeave-Projects-ChainArgos/8019bf17-5d24-43ad-b27c-a2f27a6d85c7/scratchpad/taskrock-review-src` (the planner kept them there; the folder is the page of the roadmap session at its state of 2026-12-08). Copy them to the root of the repository, keep the `LICENSE` that `gh` made, and add a `.gitignore` with the lines `node_modules/` and `.review/`.
4. Commit and push: `git add -A && git commit -s -m "chore: import the review page of the roadmap session" && git push origin main`.
5. Add the repository to the config and the project: that is the next owner task.

## Why it matters

Every task of the epic builds in this repository, and `taskrock apply` stops before it creates anything when a repository of the plan does not exist. Do this before you run `taskrock apply` on this plan. The first commit gives the builders the page that they cut down and rewrite, so the work starts from the proven map and not from nothing.

## Recommended answer

Public, because `bunx github:tailrocks/taskrock-review` clones it without a credential and the tool is Apache-2.0 like `taskrock`. If you want it private, say so: `bunx` then needs your Git credential, and the skill must say so.

## Done when

- [ ] `gh api repos/tailrocks/taskrock-review --jq '[.name,.visibility,.allow_squash_merge,.allow_merge_commit,.delete_branch_on_merge] | @tsv'` prints `taskrock-review`, `public`, `true`, `false` and `true`
- [ ] `gh api repos/tailrocks/taskrock-review/contents/src/main.ts --jq .name` prints `main.ts`
- [ ] `gh api repos/tailrocks/taskrock-review/contents/LICENSE --jq .name` prints `LICENSE`
