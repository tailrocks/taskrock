+++
key = "T-Count"
type = "Task"
title = "Expose the page count"
parent = "P-Print"
milestone = "M-Sample"
owners = ["agent:typesetter", "person:editor"]
status = "in-work"
confidence = "on-schedule"
deadline = "2027-02-09T15:00:00+07:00"
moves = [{from="2027-02-09T14:00:00+07:00", to="2027-02-09T15:00:00+07:00", by="person:editor", at="2027-02-08T09:10:00+07:00", reason="Wait for the fold test"}]
[engines.sample]
proof_batch = "proof-8"
+++

## Outcome
The press sees how many pages to fold.

## Done when
- [ ] `make count-test` returns 16.
