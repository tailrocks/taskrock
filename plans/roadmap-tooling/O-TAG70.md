+++
key = "O-TAG70"
title = "Approve the release v0.7.0"
type = "Task"
parent = "E-REL70"
blocked_by = ["T-REL70"]
milestone = "v0.7.0"
agent = "Owner"
+++
## Outcome

The owner has decided the release `v0.7.0` and, when it is approved, has pushed its tag from the owner's own shell. The agent task `Verify the release v0.7.0` then checks what the tag built. No agent session holds the owner's login or pushes a `v*` tag.

## Question

Please approve or refuse the release `v0.7.0`. It is one yes or no. A `v*` tag can be created only by an administrator of the repository (the ruleset `release-tags` of the task `Protect the release path`, whose one bypass actor is the repository role `admin`), you are its only administrator, and no agent session is signed in as you (review round 6c, A1: a session with your login could turn every ruleset and Environment of the plan off), so you push the tag yourself, from your own shell, after the checks of step 2. Nothing else of the release needs you. After the tag exists the agent task `Verify the release v0.7.0` checks that each archive's SHA-256 is in `SHA256SUMS` and that `gh attestation verify` accepts it, and writes the `pin` line that the pull request of `pin.json` of the apply gate carries.

1. Open the version pull request that the task `Release taskrock 0.7.0` merged and read its changelog bullets and the diff of the files that handle credentials: `git diff v0.6.0..$MERGE -- crates/taskrock/src/gh.rs crates/taskrock/src/apply crates/taskrock/src/config Cargo.toml Cargo.lock .cargo ':(glob)**/build.rs'`, then `git diff v0.6.0..$MERGE -- Cargo.lock | rg '^[+-]name = '` for the crates that were added, removed or changed. Provenance proves where the archive was built and not what code it holds, and these are the files whose code receives an installation token of each organisation, so this diff is what you approve (review round 6c, N1).
2. In your own shell, in a clone of `tailrocks/taskrock`, run the checks and read each result:

   ```sh
   MERGE=$(gh pr list -R tailrocks/taskrock --state merged --base main --search "Version: 0.7.0 in:body" --json mergeCommit --jq '.[0].mergeCommit.oid')
   git fetch origin && git show "$MERGE:Cargo.toml" | grep -c '^version = "0.7.0"'   # prints 1
   gh run list -R tailrocks/taskrock --workflow ci.yml --event push --branch main --commit "$MERGE" --json conclusion --jq '.[0].conclusion'   # prints success
   git ls-remote --refs origin refs/tags/v0.7.0   # prints nothing
   ```

3. When each check printed what it must, push the tag: `git push --no-follow-tags origin "$MERGE:refs/tags/v0.7.0"`. Then comment on this issue with the one word `approved`. When you refuse, push nothing and comment `refused: <the reason>`.
4. Open the run of `release.yml` for the tag (the Actions tab of `tailrocks/taskrock`) and approve the deployment of the Environment `release-tap` (one click) when it waits: the job `tap` needs it, and only then opens and merges the formula pull request of the tap.

## Why it matters

The review app, the skill and every user of `taskrock` install the released binary. The skill `taskrock-plan` checks the version of the tool, and the plugin repository raises its required version only after this release exists. A tag cannot be taken back: the release is immutable and the Homebrew tap formula follows it. The first ChainArgos apply runs the archive of this release, pinned by its SHA-256 in a workflow file that only you can change. The agent does the checking afterwards; the tag and your answer are the two things that only you can give.

## Recommended answer

`approved`, when the changelog bullets of the pull request say what you expect.

## Done when

- [ ] `C=$(gh issue view <number of this issue> --json comments --jq '[.comments[] | select(.author.login == "<owner login>") | .body] | last'); T=$(gh api repos/tailrocks/taskrock/git/ref/tags/v0.7.0 --jq .object.sha 2>/dev/null); case "$C" in approved) test -n "$T";; refused:*) test -z "$T";; *) false;; esac` exits 0 (an `approved` comment has a tag and a `refused:` comment has none)

## Capabilities

Declared in the plan and approved with this draft's digest. A builder session gets the service-account token of each vault under `credentials` and no other, and writes outside a pull request only through the protected workflow named in `external_writes`; the launcher reads this block from the approved commit, never from the issue text.

```toml
credentials = []
external_writes = []
grants = []
denies = []
owner_login = false
admin_scope = false
risk = ["credentials"]
```
