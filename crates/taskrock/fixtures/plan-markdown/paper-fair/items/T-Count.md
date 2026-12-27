+++
key = "T-Count"
type = "Task"
title = "Expose the page count"
parent = "E-Proofs"
milestone = "M-Sample"
owners = ["agent:typesetter", "person:editor"]
status = "done"
confidence = "on-schedule"
deadline = "2027-02-08T15:00:00+07:00"
moves = [{from="2027-02-08T10:00:00+07:00", to="2027-02-08T15:00:00+07:00", by="person:editor", at="2027-02-07T09:10:00+07:00", reason="Wait for the fold test"}]
seen = {by="agent:proofreader", at="2027-02-08T14:20:00+07:00", proof="make count-test passed on proof-8, all three interfaces returned 16"}
[engines.github]
issue = {number=42, url="https://github.com/ink-coop/press/issues/42"}
pulls = [{number=51, url="https://github.com/ink-coop/press/pull/51"}]
[engines.linear]
issue = {number="INK-9", url="https://linear.app/ink-coop/issue/INK-9"}
+++
## Outcome
The press sees how many pages to fold.
## Decisions already made
Count both sides.
## Steps
1. Store the count and expose it to both clients.
## Done when
- [x] `make count-test` returns 16 for proof-8 in storage and both clients.
## Out of scope
Blank inserts.
## Notes
Repeat the fold test if stock changes.
## Schemas
```sql S1 add after press.booklets
CREATE TABLE press.booklets (id integer PRIMARY KEY, pages integer NOT NULL);
```
```graphql S2 rename before catalog.Booklet.sheets
type Booklet { sheets: Int! }
```
```graphql S2 rename after catalog.Booklet.pages
type Booklet { pages: Int! }
```
```proto S3 change before print.v1.Booklet
message Booklet { int32 pages = 1; bool draft = 2; }
```
```proto S3 change after print.v1.Booklet
message Booklet { int32 pages = 1; reserved 2; reserved "draft"; }
```
```graphql S4 remove before catalog.Query.legacyCount
type Query { legacyCount: Int }
```
