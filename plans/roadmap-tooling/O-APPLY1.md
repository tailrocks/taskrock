+++
key = "O-APPLY1"
title = "Approve and run the first ChainArgos apply with the tagged 0.7.0 release"
type = "Task"
parent = "E-MIGRATE"
blocked_by = ["T-MIGOPEN", "T-SKILL", "T-REL70", "O-TAG70", "O-RECEIPT", "O-CRED", "O-ORGCFG", "T-APPLYWF", "T-ADOPT"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The converted ChainArgos draft is applied: its issues exist in the two organizations, created by the GitHub Actions workflow `taskrock-apply` of `ChainArgos/platform`, which ran the tagged 0.7.0 release of `taskrock` (never a build from `main` or from a branch), pinned by its SHA-256, after you approved the deployment on GitHub, with the signed receipt for the exact plan you reviewed.

## Question

Please be at the machine for about an hour and approve the deployments when the run summary shows what you expect. Only you can approve a deployment of the Environment `taskrock-apply`, and only you can decide that the plan is the one you reviewed. The agent does everything else with the skill `taskrock-plan`, step 8.

1. Pin the workflow. The agent opens a pull request in `ChainArgos/platform` that copies the template into `.github/workflows/taskrock-apply.yml` with three values from the release `v0.7.0`: `TASKROCK_TAG`, `TASKROCK_ASSET` (the archive for `x86_64-unknown-linux-gnu`) and `TASKROCK_SHA256` (from the release's `SHA256SUMS`). It has run `gh attestation verify` on the archive first. Compare the three values with the release page, approve the pull request (the ruleset of `Protect the organization config` requires you) and merge it.
2. Rehearse. The agent applies a four-issue draft (two issues in a sandbox repository of each organization, with one blocker edge in each direction) through the same workflow. Approve that deployment. The rehearsal settles the one thing that no dry run can: whether GitHub links a blocker across the two organizations. If it does not, stop, and the agent writes the reason in this issue.
3. In the review app, read the page `Review complete`: the summary names the owners, the repositories and the issue count you expect, and the first 8 characters of the plan digest are printed on `Confirm and create`. Use `Confirm and create` and approve the 1Password prompt for the key `taskrock-apply`.
4. The agent runs `bun <skill folder>/scripts/dispatch.ts <draft folder> --marks ... --max-create <n> --allow-owner <owner>...`. It prints the same 8 characters and the address of the run. Open the run, read the summary of the `plan` job (commit, digest, counts, SHA-256 of the binary), compare the 8 characters with the review page (an error check), and approve the deployment. The `apply` job runs three passes: `tailrocks`, `ChainArgos`, `tailrocks`.
5. When the run fails on exit code 10 (a budget or a GitHub rate limit), the agent runs `dispatch.ts collect <run id> <draft folder>`, commits the files of `.review`, and dispatches again after the time it printed; approve each run again. It converges and never creates an issue twice.

## Why it matters

This is the one irreversible step of the roadmap, and the first thing that writes to two organizations. The credential, not a check in a tool the agent runs, decides whether it happens: it exists only inside a run that waits for your approval. The release binary is the one you approved in `Approve the release v0.7.0`, and the workflow refuses any other archive, because its SHA-256 is written in a file that only you can change. A binary built by an agent is not that archive.

## Recommended answer

Go ahead when the pinned values match the release page, the rehearsal linked both edges, the run summary matches what you reviewed, and the digest prefix is the same on the review page and in the summary.

## Done when

- [ ] `gh api -H "Accept: application/vnd.github.raw" repos/ChainArgos/platform/contents/.github/workflows/taskrock-apply.yml | grep -c '^  TASKROCK_TAG: v0\.7\.'` prints `1`
- [ ] `A=$(gh api -H "Accept: application/vnd.github.raw" repos/ChainArgos/platform/contents/.github/workflows/taskrock-apply.yml | sed -n 's/^  TASKROCK_SHA256: ["]*\([0-9a-f]\{64\}\)["]*$/\1/p'); B=$(gh release download v0.7.0 -R tailrocks/taskrock -p SHA256SUMS -O - | awk '$2 ~ /x86_64-unknown-linux-gnu\.tar\.gz$/ {print $1}'); test -n "$A" && test "$A" = "$B"` exits 0 (the pinned SHA-256 is the release's)
- [ ] `D=$(mktemp -d) && gh run download <run id> -R ChainArgos/platform -n plan-input -D "$D" && test "$(cat "$D/archive.sha256")" = "$(gh api -H "Accept: application/vnd.github.raw" repos/ChainArgos/platform/contents/.github/workflows/taskrock-apply.yml | sed -n 's/^  TASKROCK_SHA256: ["]*\([0-9a-f]\{64\}\)["]*$/\1/p')"; rm -rf "$D"` exits 0 (the archive the run used is the pinned one)
- [ ] `D=$(mktemp -d) && gh release download v0.7.0 -R tailrocks/taskrock -p '*x86_64-unknown-linux-gnu.tar.gz' -D "$D" && gh attestation verify "$D"/*.tar.gz -R tailrocks/taskrock; r=$?; rm -rf "$D"; test $r -eq 0` exits 0 (the archive carries a build attestation of that repository)
- [ ] `for p in "<rehearsal issue of tailrocks>" "<rehearsal issue of ChainArgos>"; do gh api "repos/$p/dependencies/blocked_by" --jq length; done` prints `1` twice (each organization's rehearsal issue is blocked by the other's)
- [ ] `gh run view <run id> -R ChainArgos/platform --json conclusion --jq .conclusion` prints `success`
- [ ] `jq -e '.state == "done" and .done == .total and .failed == 0' <draft folder>/.review/applied.json` exits 0
- [ ] `test "$(jq -r .digest <draft folder>/.review/applied.json)" = "$(taskrock check <draft folder> --json | jq -r .plan.digest)"` exits 0 (the draft that was applied is the draft that was reviewed)
