+++
key = "T-SPIKE-REL"
title = "Release path spike: what a build attestation, an Environment tag rule and a code-owner ruleset do on GitHub"
type = "Task"
parent = "E-REL53"
blocked_by = ["O-SCRATCH"]
repo = "tailrocks/taskrock-plugins"
milestone = "v0.5.3"
agent = "tailrocks-cicd-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-security-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "high"
+++
## Outcome

Six facts about GitHub that the release path of `tailrocks/taskrock` relies on are measured in scratch repositories of the throwaway account `taskrock-scratch-owner`, and each is written as one line `RESULT R<n> PASS|FAIL <what was seen>` in `plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md`. A `FAIL` means a rule of the plan is wrong: the task is given back with the line, and the plan text is changed before `The release workflow` or `The Homebrew tap formula` is built. The task asks the owner nothing: it uses only the two tokens that `Create two throwaway GitHub accounts` put into the vault `agent-github-scratch` (the items `cred-github-scratch-owner` and `cred-github-scratch-agent`), which the launcher hands to a session that declares that vault and to no other.

## Decisions already made

- Why a spike: the plan was reviewed against GitHub's documentation, which does not settle these six points (round 6, F2, F7, F11), so no task may rely on them until a run shows them. Nothing here touches `ChainArgos` or `tailrocks`.
- Files of `tailrocks/taskrock-plugins`, exactly: `plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md` (new, the results), `plugins/taskrock/skills/taskrock-plan/spikes/release.ts` (new, strict TypeScript for Bun, no dependency: it creates the scratch repositories, runs the cases, prints the six lines and deletes the repositories) and `plugins/taskrock/skills/taskrock-plan/spikes/release.test.ts` (it parses the results file and fails on a missing case). `T-SPIKE-GATE` adds to the same results file, so it waits for this task.
- R1, attestation by event. In a public scratch repository a workflow `release.yml` builds a tarball of a text file, and attests it with `actions/attest-build-provenance` on a push of a tag `v*` and, in a second copy of the case, on a `pull_request` run. `gh attestation verify <archive> -R <repo> --signer-workflow <repo>/.github/workflows/release.yml --source-ref refs/tags/v1 --source-digest <commit>` must accept the tag archive and must refuse the pull request archive (a bare `-R <repo>` verify must accept both: that is the weakness the flags close). R1 passes when exactly that happens.
- R2, the form of `--source-digest`. R2 records which spelling of the commit the flag accepts (`<40 hex>` or `sha1:<40 hex>`) with the installed `gh`, and prints the one that the workflow and the Done when commands of `The apply workflow` and `Approve and run the first ChainArgos apply` must use. R2 passes when one spelling is accepted and a wrong digest is refused.
- R3, Environment tag rule and secrets of a pull request run. A scratch repository has the Environment `release-tap` (custom deployment policy: tags `v*` only), a secret `S_ENV` in it and a secret `S_REPO` of the repository. A workflow with `pull_request` and `push: tags` has a job `leak` with `environment: release-tap` that prints `${#S_ENV}` and `${#S_REPO}` (the lengths, never the values). A pull request run from a same-repository branch must be refused by the Environment (the job does not start, `S_ENV` has length 0) while `S_REPO` has a length above 0 when a second job without the Environment reads it (the control: a repository secret is reachable by a branch run, an Environment secret is not); a tag `v1` run must reach the Environment. R3 passes when all three hold. It is the proof that moving the App secrets into the Environment closes the pull request path of F11.
- R4, immutable releases. R4 finds the setting and the API path of "Immutable releases" for a repository (the names of the setting and of its endpoint are suspected, not known), turns it on, publishes a release with an asset, tries to replace the asset and to move the tag, and reads `isImmutable`. R4 passes when the replacement and the tag move are refused, `isImmutable` is `true`, and the endpoint that reads the setting is printed in the line (the Done when of `Protect the release path` uses it).
- R5, code owner review with 0 approvals. A scratch repository has a ruleset on its default branch with `required_approving_review_count: 0`, `require_code_owner_review: true`, and `.github/CODEOWNERS` naming `/.github/workflows/**` for the owner account. A pull request of `taskrock-scratch-agent` that changes a file outside that path must be mergeable with no approval; a pull request that changes `.github/workflows/x.yml` (made by an owner-token commit on the branch, since the agent token cannot write workflows) must stay blocked (`reviewDecision` is `REVIEW_REQUIRED`) until the owner approves. R5 passes when both hold. It decides whether `tailrocks/taskrock` can protect its release files without making every pull request wait for the owner.
- R6, tag creation. A scratch repository has the tag ruleset of `Protect the release path` (target tags `v*`, restrict creation, update and deletion, one bypass actor, the repository role `Admin`) and `taskrock-scratch-agent` as a collaborator with write access. With the agent token, `git push origin <sha>:refs/tags/v9.9.9`, the API call `POST /git/refs` for the same tag, and a `gh release create v9.9.9 --target <sha>` must each be refused (a rule violation or a 403) and `git ls-remote --tags` must still list no `v9.9.9`; with the owner token the same push succeeds, and moving and deleting that tag with the agent token are refused too. R6 passes when all of that holds. It is the proof that no agent can create a tag and so no agent can obtain an attested release (review round 6c, A2).
- Every scratch repository is deleted by the script at the end with the owner token, and the script prints `deleted <repo>` for each. Tokens come from the environment of the run only and are never written to a file or printed.

## Steps

1. Write `release.test.ts` (it fails while the results file is missing).
2. Write `release.ts` with the six cases, one function each, each returning the line it prints.
3. Run it with the two tokens and write the output into `gate-spikes.md` under `## Release path`.
4. Run the Done when commands.
5. When a line is `FAIL`, write in the pull request which sentence of which task of this plan is wrong and stop.

## Done when

- [ ] `bun test plugins/taskrock/skills/taskrock-plan/spikes/release.test.ts` exits 0 and its summary has `1 pass` and `0 fail`
- [ ] `awk '/^RESULT R/ {print $2 " " $3}' plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md | paste -sd, -` prints `R1 PASS,R2 PASS,R3 PASS,R4 PASS,R5 PASS,R6 PASS` (a missing case or a `FAIL` changes the line)
- [ ] `grep -c '^deleted ' plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md` prints `6` or more, and `T=$(op read "op://agent-github-scratch/cred-github-scratch-owner/credential"); GH_TOKEN="$T" gh repo list taskrock-scratch-owner --json name --jq length` prints `0` (no scratch repository is left)
- [ ] `mise run check` exits 0

## Out of scope

- Any change of `tailrocks/taskrock`, `tailrocks/homebrew-tap` or `ChainArgos`.
- Writing the release workflow or the tap job (the tasks `The release workflow` and `The Homebrew tap formula`).
- The apply gate's own checks (`Gate spike`).

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = ["agent-github-scratch"]
external_writes = ["github-scratch:scratch"]
grants = []
denies = ["owner-login:use"]
owner_login = false
admin_scope = false
risk = ["credentials"]
```
