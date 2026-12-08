+++
key = "E-GATE"
title = "The approval gate: marks, plan identity and the owner allowlist"
type = "Epic"
parent = "INIT"
milestone = "v0.6.0"
+++
## Outcome

- `taskrock apply --marks <file>` refuses, before its first write, a plan whose settings or whose issues (containers included) are not approved at their current hash, and the hash covers every front matter key and the `plan.toml` defaults.
- `taskrock apply` writes only to the owner of the plan and to owners named with `--allow-owner`, and prints what it will write.

## Decisions already made

- Owner decision of 2026-12-08: the gate is advisory for dry runs and for the taskrock plan itself. Before the first ChainArgos apply it is a control: a signed receipt (the epic of the review package) that the owner releases with a biometric.
- One mark for each issue, with the hash the browser saw; group and part state is derived and never stored.
- Train A (unblock a safe apply), with the "One draft holds a whole roadmap" and "`apply` stops cleanly" epics. The gate starts at `check --json`.

## Not yet specified

None.

## Out of scope

- Writing marks (the review package) and the signed receipt.

## Done when

- [ ] `gh api repos/tailrocks/taskrock/issues/<number of this issue>/sub_issues --paginate --jq '[.[] | select(.state == "open")] | length'` prints `0`
- [ ] `cargo nextest run -p taskrock --locked -E 'binary(apply_marks) | binary(apply_owners)'` exits 0 and has no `failed`
