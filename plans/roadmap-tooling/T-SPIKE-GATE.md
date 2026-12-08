+++
key = "T-SPIKE-GATE"
title = "Gate spike: what GitHub does with CODEOWNERS, rulesets, Environment branch rules, OIDC claims and App permissions"
type = "Task"
parent = "E-REVIEW"
blocked_by = ["O-SCRATCH", "T-SPIKE-REL"]
repo = "tailrocks/taskrock-plugins"
milestone = "v0.7.0"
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

Eight facts about GitHub that the apply gate and the `admin-ops` Environments rely on are measured in scratch repositories of the throwaway accounts, and each is written as one line `RESULT G<n> PASS|FAIL <what was seen>` in `plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md` under `## Gate`. A `FAIL` means a rule of the plan is wrong: the task is given back with the line and the plan text is changed before the owner creates the gate. The task asks the owner nothing. It uses only the two tokens of the vault `agent-github-scratch` (the items `cred-github-scratch-owner` and `cred-github-scratch-agent`), which the launcher hands to a session that declares that vault and to no other. It blocks the owner tasks `Protect the organization config and the apply gate` and `Create the apply credential`, the workflow task and the first apply, so no owner is asked to build a gate that an agent has not first failed to get around.

## Decisions already made

- Why a spike: the round 6 review marked these points suspected because the GitHub documentation does not settle them (F2, F6, F9, F15). Each is cheap to measure and expensive to get wrong.
- Files of `tailrocks/taskrock-plugins`, exactly: `plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md` (the file of `T-SPIKE-REL`; this task appends the section `## Gate`), `plugins/taskrock/skills/taskrock-plan/spikes/gate.ts` (strict TypeScript for Bun, no dependency; creates the scratch repositories, runs the cases, prints the lines, deletes the repositories) and `plugins/taskrock/skills/taskrock-plan/spikes/gate.test.ts`. The accounts and the tokens are those of `Create two throwaway GitHub accounts`: the owner token plays the owner and the agent token plays an agent App without the `workflows` permission.
- G1, CODEOWNERS locations. A repository with the ruleset `protect-apply-gate` of `Protect the organization config and the apply gate` (1 approval, code owners, dismiss stale, last push approval, no bypass) and the file `.github/CODEOWNERS` with the five lines of that task. The agent token opens three pull requests: one that adds a root `CODEOWNERS` with a catch-all line, one that adds `docs/CODEOWNERS`, one that changes a line of `.github/CODEOWNERS`. Each must be blocked until the owner approves (`gh pr view --json reviewDecision,mergeStateStatus`), and `gh api repos/<r>/codeowners/errors --jq '.errors | length'` prints `0`. The control: the same three pull requests against a repository whose only file is a root `CODEOWNERS` with the line `/taskrock.toml`: the one that adds `.github/CODEOWNERS` is not blocked by the code-owner rule (the F1 attack). G1 passes when the three are blocked in the fixed layout and the control is open.
- G2, stale approval. After the owner approves a pull request of the agent, the agent pushes one more commit to its branch: the approval must be dismissed (`reviewDecision` becomes `REVIEW_REQUIRED`) and the pull request must not merge. The control: with `dismiss_stale_reviews_on_push` and `require_last_push_approval` off, the same push leaves it mergeable. G2 passes when the fixed ruleset blocks and the control does not.
- G3, Environment branch rule. A repository has an Environment `gate` with the owner as required reviewer, a secret `S_ENV`, and deployment branches "Selected branches and tags" with the one rule `main`; its workflow has `workflow_dispatch` and a job `if: github.ref == 'refs/heads/main'` with `environment: gate` that prints the length of `S_ENV` and never the value. The agent token creates a branch `feat/x` from `main` and the owner token dispatches the workflow with `--ref feat/x`: the job is skipped or refused and `S_ENV` is never available. The control: the Environment set to "Protected branches only" with a ruleset on `feat/*` and the owner token dispatching from `feat/x`: the case records whether that Environment deploys (the answer decides whether the plan's words "not Protected branches only" are right; either answer is written in the line). G3 passes when the fixed Environment refuses the branch run.
- G4, workflow files. The agent token (no `workflows` permission) pushes a branch that changes `.github/workflows/gate.yml`: the push must be refused with a message about the `workflow` scope. It pushes a branch that adds a file outside `.github/workflows` and creates a pull request: that must work. G4 passes when both hold. It is the proof that the agents' Apps cannot put a changed workflow on any branch, which the secrets of the gate repository rely on.
- G5, which permission writes a secret. With the owner token read `X-Accepted-GitHub-Permissions` (`gh api -i`) of `PUT repos/<r>/actions/secrets/<name>`, `PUT repos/<r>/environments/<env>/secrets/<name>` and `PUT repos/<r>/dependabot/secrets/<name>`, and record the permission names. G5 passes when the three headers are read and printed in the line. The result decides whether an App with `Secrets` write can overwrite the Environment secrets of the gate (round 6, F9): the line says `environment secrets need <names>`.
- G6, App permission changes by API. Read the OpenAPI description of GitHub (`gh api repos/github/rest-api-description/contents/descriptions/api.github.com/api.github.com.json -H "Accept: application/vnd.github.raw"`) and list every path under `/app` and `/app-manifests` and every operation that changes the permissions of an installation or creates or deletes a private key of an App. G6 passes when the list is printed and states `no operation changes the permissions of an App or creates its private key` (a `FAIL` names the operation and the plan changes: `app-permissions` and `app-key-rotate` become admin-ops actions, and the owner steps of `Approve and run the first ChainArgos apply` item 7 and of the ChainArgos plan's N4.60 go).
- G7, OIDC claims of an Environment job. A public scratch repository has a workflow with `id-token: write` and a job with `environment: gate` that requests the OIDC token and prints the decoded claims `sub`, `job_workflow_ref`, `ref` and `environment`. It runs once from `main` and once from a branch `feat/x` with the Environment's rule widened for the test. G7 passes when the lines record `sub` (the expected form is `repo:<user>/<repo>:environment:gate`), `job_workflow_ref` (`<user>/<repo>/.github/workflows/<file>@refs/heads/main`) and show that `sub` is the same for both refs (so the trust policy of the AWS role must pin `job_workflow_ref` to `refs/heads/main`, not only `sub`).
- G8, a suspended installation. A scratch GitHub App owned by the throwaway account is installed on a scratch repository with Contents write, and a ruleset blocks direct pushes to `main` for everyone but the owner. With the installation active, the App token can create a file on a new branch. The owner suspends the installation through the API (`PUT /app/installations/<id>/suspended` with the App's JWT; the setting page does the same for an organization owner, and the spike records which of the two exists): an existing installation token must now be refused (`401` or `403`) and a new `POST /app/installations/<id>/access_tokens` must be refused too; after `DELETE /app/installations/<id>/suspended` both work again. G8 passes when the three answers hold. It decides whether the window procedure of the ChainArgos plan (07 N4.76: suspend the Apps, turn the ruleset off, commit, turn it on, unsuspend) really closes the window in which an agent's App could push (review round 6c, N2).
- Every scratch repository is deleted at the end with the owner token and the script prints `deleted <repo>` for each; tokens come from the environment only and are never written or printed. A run that finds an unexpected result prints `FAIL` and the evidence and does not hide it.

## Steps

1. Write `gate.test.ts` (it fails while the section `## Gate` is missing).
2. Write `gate.ts` with eight functions, one per case.
3. Run it with the two tokens and append the output to `gate-spikes.md`.
4. Run the Done when commands.
5. When a line is `FAIL`, write in the pull request which sentence of which task of this plan or of the ChainArgos plan (`07-naming.md` N4.76) is wrong, and stop.

## Done when

- [ ] `bun test plugins/taskrock/skills/taskrock-plan/spikes/gate.test.ts` exits 0 and its summary has `1 pass` and `0 fail`
- [ ] `awk '/^RESULT G/ {print $2 " " $3}' plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md | paste -sd, -` prints `G1 PASS,G2 PASS,G3 PASS,G4 PASS,G5 PASS,G6 PASS,G7 PASS,G8 PASS` (a missing case or a `FAIL` changes the line)
- [ ] `grep -c '^deleted ' plugins/taskrock/skills/taskrock-plan/docs/gate-spikes.md` prints `14` or more, and `T=$(op read "op://agent-github-scratch/cred-github-scratch-owner/credential"); GH_TOKEN="$T" gh repo list taskrock-scratch-owner --json name --jq length` prints `0`
- [ ] `mise run check` exits 0

## Out of scope

- Any change of `ChainArgos` or `tailrocks`.
- Writing the workflow, the rulesets or the Environments for real (the tasks `The apply workflow`, `Protect the organization config and the apply gate` and `Create the apply credential`).
- AWS: the spike reads the claims that GitHub sends; the AWS trust policy is tested by the ChainArgos plan's N4.76 Done when.

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = ["agent-github-scratch"]
external_writes = []
grants = []
denies = ["secrets:write"]
owner_login = false
admin_scope = false
risk = ["credentials"]
```
