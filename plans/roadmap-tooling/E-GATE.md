+++
key = "E-GATE"
title = "The approval gate: marks, plan identity and the owner allowlist"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- `taskrock apply --marks <file>` refuses, before its first write, a plan whose settings or whose issues (containers included) are not approved at their current hash, and the hash covers every front matter key, the `plan.toml` defaults, the part of the issue, the issue before it in that part and its owner-gate flag.
- The hash is one written contract (`docs/approval-hash.md`: the fields, the canonical JSON, the normalised text, SHA-256) with a shared file of test vectors that the core and the review app both test against.
- `taskrock apply` writes only to the owner of the plan and to owners named with `--allow-owner`, and prints what it will write.

## Decisions already made

- Owner decision of 2026-12-08: the gate is advisory for dry runs and for the taskrock plan itself. Before the first ChainArgos apply two layers apply (round 5): the control is the workflow gate (the apply runs only as the GitHub Actions workflow `taskrock-apply` of the gate repository `ChainArgos/taskrock-gate`, in a protected Environment whose required reviewer is the owner and whose deployment rule is `main` only; the run reads no journal, marks or result file of the agent's commit; the GitHub App token that creates issues exists only inside that run, and no agent environment has a write credential), and a signed receipt (the epic of the review package) is a second layer and a mistake guard. The marks, `--allow-owner` and the receipt protect against mistakes, not against the agent that runs `apply`; a same-user agent is stopped by none of them, only by the workflow gate. `--allow-owner` is required for every real run, and the `[apply]` rules come only from the organization's config on GitHub, which a ruleset and `CODEOWNERS` protect.
- One mark for each issue, with the hash the browser saw; group and part state is derived and never stored.
- Train A (unblock a safe apply), with the "One draft holds a whole roadmap" and "`apply` stops cleanly" epics. The gate starts at `check --json`.

## Not yet specified

None.

## Out of scope

- Writing marks (the review package) and the signed receipt.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_marks) | binary(apply_owners) | binary(approval_vectors)'` exits 0 and has no `failed`
- [ ] `bun crates/taskrock/fixtures/approval-hash/generate.ts --check` exits 0
