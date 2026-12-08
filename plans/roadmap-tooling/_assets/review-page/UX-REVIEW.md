# UX review of the roadmap review site

Reviewed 2026-12-08 against `VISUAL-DESIGN.md`. Every view was walked in headless Chrome at 400, 700 and 1280 px, in light and dark (171 screenshots). Review clicks ran only on a throw-away server on port 4190 with a temp `REVIEWS_FILE`; that server and file are removed, and the real `reviews.json` is still `{}`. I did not edit code.

Screenshot folder: `/private/tmp/claude-501/-Users-donbeave-Projects-demo/8019bf17-5d24-43ad-b27c-a2f27a6d85c7/scratchpad/review-page/shots/ux/`. Files are named `ux-<view>-<width>-<theme>.png`. Below, `SHOTS/` means that folder. `*` means 400, 700 or 1280, light or dark.

Overall: the new map is a real step forward. In the ten-second test it passes for "what first" (W0 has a "Start here" badge) and "what is mine" (the orange person count), and each wave has one colour. It falls short on "what's next and how are connections related", on reviewing as a flow, and on consistency with the pages around it. Checked and fine: no horizontal overflow, no console errors, big picture fits 800 px at all widths, and a render takes about 50 ms.

## 1. Top 10 problems, ranked

### 1. Reviewing is split across four places and the counts disagree (High)
- Screenshots: `SHOTS/ux-review-after-clicks-1280-light.png`, `SHOTS/ux-review-after-1280-light.png`, `SHOTS/ux-review-change-1280-light.png`.
- What is wrong: I approved W1 and requested changes on W2 on the map. The map line says "2 of 7 waves", but the header chip still says `0/1019` and the Review summary says "Nothing reviewed yet" and "0 Changes requested". The summary lists only plans ("Plan 00 ...") and has no waves, no epics and no link to the map (0 links to `#/map`). So the owner cannot find "what I asked to change" anywhere, and cannot see overall progress. Three scales exist: 1019 issues, 112 epics, 7 waves.
- Also: "Request changes" shows no comment box and no hint to write what to change. The only feedback is a small red X, and an approved wave shows only a tiny green outlined tick. A verdict is easy to miss and has no word.
- Fix: one progress model. Put a "Your review" strip in the map header: `2 of 7 waves · 0 of 112 epics`, with one click to "what you asked to change". Make the Review summary group by wave, then epic, list every Change and Question with its comment, and link each to the map position. After Change or Question, open the comment box at once. Show a word on a verdict ("Approved", "Change asked") on the card, not only an icon.

### 2. The big picture hides the connections you asked for (High)
- Screenshots: `SHOTS/ux-l0-1280-dark.png`, `SHOTS/ux-l0-400-light.png`, `SHOTS/ux-l0-hover-w3-1280-light.png`.
- What is wrong: by default the first screen has seven cards joined by faint grey arrows, and a blank band above them where arcs only appear on hover. Touch and 400 px users cannot hover, and a tap opens the wave, so they never see a dependency. When the arcs do appear, a bare number (66, 422, 138) sits on each. It means "task links", is explained only in small print, and says nothing to a newcomer. The arcs from W1 pile on top of each other. The legend ("needs" dashed black, "unlocks" in the wave colour) must be learned.
- Fix: draw the one thing that matters by default: a "critical path" strip under the cards ("W0 decisions, then W1a, then W1b, then W1c ...") with plain words. Replace the numbers with "needs 3 of your decisions" on hover or focus. At 400 px show the same as a line under each card ("Needs: W0. Unlocks: W2 to W6") without hover.

### 3. At 400 px the task card covers 72% of the screen and the breadcrumb overlaps the journey dots (High)
- Screenshots: `SHOTS/ux-vp-card-400-light.png`, `SHOTS/ux-vp-w1-400-light.png`, `SHOTS/ux-card-400-dark.png`.
- What is wrong: (a) on every wave and epic at 400 px, the breadcrumb text "W1 Alpha on 3 chains" is drawn under the seven colour dots and is unreadable (a visible overlap bug). (b) The task card is a fixed sheet 576 of 800 px tall with no dimmed background. The task you tapped, and the graph, are hidden behind it, so you cannot see where you are. "Full details" is below the fold.
- Fix: at 400 px put the journey dots on their own row, below the breadcrumb, or hide them (the breadcrumb is enough). Make the card a half sheet (about 45% height) with a close handle, dim the page behind, and pin "Full details" and the verdict buttons in a footer.

### 4. Labels and codes a newcomer cannot read (High)
- Screenshots: `SHOTS/ux-card-1280-light.png`, `SHOTS/ux-w1-1280-light.png`, `SHOTS/ux-w0-1280-light.png`.
- What is wrong: "W1a", "01 A2.6", "09 C0.14", "(J1, J2)", "products", "Step 1 Mostly first", "epic", "relaxed link". The same word "Wave" has two meanings: W0 to W6 on the map, and "Wave 18 after its blockers" on the issue page sidebar and "Wave 1 ... 22" on the project Roadmap tab (`SHOTS/ux-proj-roadmap-1280-light.png`, `SHOTS/ux-issue-1280-light.png`). "Products" in the wave header are the "lanes" on the page (Alpha, Chain data ...). "Decisions" is also a lane name and an epic name.
- Fix: one glossary, used everywhere. Say "Phase 0 to 6" or keep "Wave", but rename the project roadmap and issue sidebar to "Dependency depth". Say "area" for products, "group of tasks" for epic, "release" for W1a with its name first ("Read-only Alpha (W1a)"). Hide plan keys (`01 A2.6`) behind a small "ID" label that shows on hover; lead with the title.

### 5. W1 and W3 are not "about 12 boxes"; the step columns do not carry the order (High)
- Screenshots: `SHOTS/ux-w3-1280-light.png`, `SHOTS/ux-w1-all-1280-light.png`, `SHOTS/ux-w1-400-light.png`.
- What is wrong: W3 is 26 boxes and 3290 px tall at 1280, W1 "All of W1" is 46 boxes and 4550 px. Most boxes land in Step 1 and stack in one column; Steps 2 to 4 are mostly empty (right half of the page is blank). This breaks the stated checklist item 8 and means "what is next" is not visible. The numbered longest chain (1, 2, 3 ... 7) jumps between lanes in an order that does not match reading order (W1 at 400 px reads 3, 1, 4, 2, 6, 5 from top to bottom), and one box in the W1 steps has a double arrow head.
- Fix: in a wave, show only the first lane group open, and collapse the others to one line each ("Audit: 8 epics, 4 yours"). Cap the open view at about 12 boxes and add "Show 14 more". Draw the numbered chain as a separate strip at the top ("Longest path: 1 Naming standard, 2 Rename, 3 ..."), and drop the numbers from the boxes. Remove the double arrow or explain it.

### 6. Hovering one box draws arrows across the whole page and through other boxes (Medium)
- Screenshots: `SHOTS/ux-w3-hover-1280-light.png` (mouse on "Gateway"; `SHOTS/ux-w3-1280-light.png` is the same page at rest). Related at epic level: `SHOTS/ux-card-1280-light.png`.
- What is wrong: in focus mode the curved arrows run 1500 px through faded boxes and across their text (the arrow crosses "Connect every service", "Operations and backup"). At epic level the dashed needs-lines cross the text of faded tasks. At the same time the faded boxes drop to 0.28 opacity, so the first steps of an epic ("can start first") are the least readable thing on screen once a task is selected.
- Fix: draw links as short elbow lines between neighbouring steps, or draw nothing and show "Needs: ..." and "Unlocks: ..." chips on the box and in the card. Never fade to below about 0.5 opacity for text; use an outline-only style instead. Send the arrows behind the text layer.

### 7. The card hides its own actions and its list is cut off (Medium)
- Screenshots: `SHOTS/ux-vp-card-1280-light.png`, `SHOTS/ux-card-1280-light.png`.
- What is wrong: at 1280 the card is a sticky panel 666 px tall with a scroll area (content 812 px). The last "Unblocks" line is cut at the border with no scroll hint, and "Full details" is the last item, off screen. The card has no review buttons, so the owner must leave the map to review a task. For W0 decisions (the owner's own work) there is no "mark as decided" and no "what you must give" line.
- Fix: put title, "Waits for" and "Unblocks" counts, and the buttons "Full details" and the review verdicts in a pinned header. Collapse the two lists to the first 3 with "Show all 5".

### 8. The map, proposal and GitHub pages are three products with three looks (Medium)
- Screenshots: `SHOTS/ux-proposal-1280-light.png`, `SHOTS/ux-home-1280-light.png`, `SHOTS/ux-l0-1280-light.png`.
- What is wrong: the proposal uses different wave colours (W5 cyan, W6 lime; the map has W5 yellow, W6 grey) and different wave names ("Owner decisions and accounts needed now" against "Your decisions"). The header menu has no "you are here" mark for Map or Proposal (no `aria-current`). The map's own toolbar repeats "Full proposal · Issues · Review summary", and the header repeats Proposal. `#/home` is a separate home page that nothing links to, while the logo goes to the map. The home page calls itself "An imitation of GitHub", which means nothing to the owner.
- Fix: one source for wave names and hues. One nav: Map, Proposal, Review, Browse (GitHub pages). Mark the current one. Drop the "Older pages" line from the toolbar and delete `#/home` (send it to `#/map`).

### 9. Long-form pages are walls (Medium)
- Screenshots: `SHOTS/ux-proposal-1280-light.png`, `SHOTS/ux-org-400-light.png`, `SHOTS/ux-proj-table-400-light.png`.
- What is wrong: the proposal is 45,500 px tall at 1280 and 80,000 px at 400 (888 tasks, one document), the exact problem the map was built to fix, and it stays a top nav item. The org page at 400 px is 7,000 px (34 repositories). The project table at 400 px cuts off its columns and scrolls sideways inside the page.
- Fix: keep the proposal only for the six reference sections (risks, cuts, owner list), link each wave's long text from the map's wave header ("Read the full wave text"), and open it at that wave. Page the repository list (10 plus "show all").

### 10. The review buttons are many, tiny and wordless (Medium)
- Screenshots: `SHOTS/ux-l0-1280-light.png`, `SHOTS/ux-l0-400-light.png`, `SHOTS/ux-w1-1280-light.png`.
- What is wrong: each wave card has four icon-only buttons (tick, cross, question, speech bubble), 28 px wide. The tab order is five stops per wave, 35 stops for the seven waves, before reaching any other control. "Cross" means "request changes", which reads as "delete" or "close". Approve on a wave does nothing for its epics, so "approve a whole wave" is not a thing: 7 waves plus 112 epics are separate marks.
- Fix: use words for the wave level: one "Approve wave" button and a "More" menu for change, question and comment. Add "Approve all epics in this wave" with an undo toast. Make the cross a speech-bubble-with-pencil icon labelled "Change". Keep arrows as the way to move between waves.

## 2. Quick wins (each under an hour)

1. Fix the breadcrumb and dot overlap at 400 px (problem 3a).
2. Add `aria-current="page"` and a visible underline to the active header link.
3. Replace the arc numbers with "needs 3 of your decisions"; show the words "needs" and "unlocks" on the arc itself.
4. Put the words "Approved", "Change asked", "Question" under the card buttons when set.
5. Show a comment box right after "Request changes" or "Question".
6. Make the header chip `0/1019` count what the map counts, or relabel it "Issues reviewed".
7. Raise the faded opacity from 0.28 to about 0.5, and never fade the focused box's neighbours in the same step.
8. Name colours the same in the proposal as on the map (one `waves` table).
9. Change the empty band above the big-picture cards: use it for the critical-path strip.
10. Show the owner count on W0 as "16 decisions for you" rather than "16 tasks 16".
11. In the review summary, replace "Open an issue and choose Approve..." with a link to the map.
12. Hide plan keys on boxes; show them in the card and on hover.

## 3. Bigger improvement ideas

- Guided tour mode: a "Walk me through it" button on the big picture. It steps through W0, W1a, W1b, W1c, then the rest, one screen each, with "Next" and a progress ring, and it records the verdict at the end of each step. This is the answer to "approve a whole wave" and "what next".
- "In plain words" summary on every wave header: three lines (what you get, what it needs, what it needs from you), written once per wave and edited by hand.
- Progress ring on each wave card, for reviewed share (approved, change, question as three arcs), and one big ring in the header. This replaces the three disagreeing counters.
- "What I asked to change" panel: one page that lists the comment, the wave or epic, and a "Mark as handled" tick. This turns the Review summary into the owner's to-do list.
- One merged navigation: Map, Review, Proposal, Browse. Browse holds the GitHub-style pages and the project views.
- Collapse lanes in a wave: one line per area, with a mini bar of tasks, opened on click.
- Critical path strip for each wave.

## 4. What to remove or simplify

- Remove `#/home` and the "An imitation of GitHub" copy. Send people to the map.
- Remove the "Older pages" link line from the map toolbar (the header already has them).
- Remove the numbered chain badges from boxes (move to a strip).
- Remove the double-headed arrow, and the continuous vertical line at 400 px (it joins boxes that have no link).
- Remove the project Roadmap tab's "Wave 1 to 22" axis, or rename it; it clashes with W0 to W6.
- Remove per-box review buttons at epic level in the default view (keep wave-level and a bulk "approve epics").
- Merge the three progress counters into one.
- Keep the proposal only for reference sections; the map replaces its "wave by wave" content.

## 5. Proposed fix plan (for the owner to confirm)

1. Bugs first (half a day): breadcrumb and dot overlap at 400 px; card as half sheet with pinned footer; faded opacity; remove the double arrow and the 400 px spine line.
2. One review model (one to two days): one progress strip; Review summary by wave and epic, with comments and links to the map; header chip fixed; a visible verdict word; comment box after Change; "Approve all epics in this wave" with undo.
3. One vocabulary (half a day): one wave table for names and colours; rename "Wave 18" and "products"; hide plan keys; add a small glossary link in the map header.
4. Connections you can read (one day): critical-path strip on the big picture; "needs and unlocks" words instead of numbers; short elbow lines inside a wave; no arrows over text.
5. Less on screen (one day): collapsed lanes and "Show more" in W1 and W3; cap at about 12 boxes.
6. Navigation (half a day): Map, Review, Proposal, Browse; active mark; delete `#/home`.
7. Then the bigger ideas, in this order: guided tour, plain-words summary per wave, progress rings.

Please confirm 1 to 3 first. Items 4 to 6 depend on how you answer: do you want to approve a whole wave in one click (problem 10), and do you want the proposal page kept as a reference only (problem 9)?

## Not checked

- Real touch input (hover versus tap on a phone); I inferred it from the code and the 400 px layout.
- Screen readers; I checked names, the tab order and `aria-current` only in the DOM.
- Contrast ratios were not measured; the faded opacity (0.28) is from the CSS, and the claim that it is too low follows from that.

## Status after version 2 (2026-12-08)

All of fix plan steps 1 to 7 are built; `bun scripts/shoot-v4.ts <base url>` re-checks them (shots in `shots/v4/`). Top 10: 1 one review model and one count (task groups reviewed) on the header, map, Review page; 2 needs and unlocks written on every card and box, longest-path strip, elbow lines only where they cross no box; 3 half sheet card, toolbar rows at 400 px; 4 one wave table, glossary, plan keys only in the card; 5 about 12 boxes, other areas folded; 6 focus keeps text at full strength, lines never cross boxes; 7 card header and footer pinned; 8 one navigation (Map, Review, Browse), proposal is reference only, `#/home` gone; 9 proposal linked from the map and Review only; 10 words on buttons, one "Approve all in Wn" with Undo.
