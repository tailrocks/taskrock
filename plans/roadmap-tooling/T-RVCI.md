+++
key = "T-RVCI"
title = "Add the CI workflow with the Required check"
type = "Task"
repo = "tailrocks/taskrock-review"
parent = "E-REVIEW"
blocked_by = ["T-RV1"]
milestone = "v0.7.0"
agent = "tailrocks-cicd-engineer"
runtime = "claude"
model = "claude-sonnet-5-5"
effort = "high"
review_agent = "tailrocks-code-reviewer"
review_runtime = "codex"
review_model = "gpt-6.2-sol"
review_effort = "medium"
+++
## Outcome

Every pull request and every push to `main` runs the typecheck and the tests of the package in GitHub Actions, and the aggregate job `Required` passes only when they pass.

## Decisions already made

- New file `.github/workflows/ci.yml`. There is no generator for a Bun repository, so the file is written by hand.
- Triggers: `pull_request` and `push` on `main`. `permissions: contents: read`. `concurrency` groups by the workflow and the ref and cancels runs in progress for a pull request only.
- Job `check`: `runs-on: ubuntu-26.04` (the runner of `tailrocks/taskrock`, `.velnor/rust-ci.toml`), steps `actions/checkout`, `oven-sh/setup-bun` with `bun-version: 1.4.5`, `bun install --frozen-lockfile`, `bun run check`. Pin each action to the full commit SHA of its latest release and write the tag in a comment; look the SHAs up with `gh api repos/<owner>/<repo>/git/ref/tags/<tag>`.
- Job `Required`: `needs: [check]`, `if: always()`, `runs-on: ubuntu-26.04`, one step that fails unless `needs.check.result` is `success`.
- `mise.toml` gets the tool `"aqua:rhysd/actionlint" = "1.7.7"` so the workflow is linted. `.github/dependabot.yml` is not added: the organization uses Renovate.
- Tests of the file: none in the repository. The pull request proves it by its own run.

## Steps

1. Look up the SHAs of the two actions.
2. Write `ci.yml`.
3. Push the branch and open the pull request as a draft, then mark it ready when `bun run check` passes locally.
4. Read the run of the pull request.

## Done when

- [ ] `mise exec -- actionlint .github/workflows/ci.yml` exits 0
- [ ] `grep -c 'uses: .*@[0-9a-f]\{40\}' .github/workflows/ci.yml` prints `2`
- [ ] `gh run list -R tailrocks/taskrock-review --workflow ci.yml --branch feat/issue-<number of this issue> --limit 1 --json conclusion --jq '.[0].conclusion'` prints `success`
- [ ] `gh api repos/tailrocks/taskrock-review/commits/<head sha of the pull request>/check-runs --jq '[.check_runs[] | select(.name == "Required") | .conclusion] | first'` prints `success`

## Out of scope

- The branch ruleset (an owner task) and the contract job against `taskrock` (a later task).
- Releases and publishing.
