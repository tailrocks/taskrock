# Roadmap map: visual design

> Since version 3 (`EXEC-DESIGN.md`) the home page is the Overview (`#/`), and this map is the Advanced view at `#/map`.

The proposal page (`#/proposal`) is one long document: 7 waves, 112 epics, 888 tasks, risks and cut lists, all as text. The owner called it too complex. This note picks a visual form for a reader with ADHD. The new view is the home page (`#/` and `#/map`); the proposal page and the issue pages remain.

## 1. The data and the reader's questions

| Fact (measured from `review.next.json`, `waves.json`, `proposal.json`) | Consequence for the picture |
|---|---|
| 7 waves in priority order (W0 to W6): 16, 262, 93, 112, 123, 64 and 218 tasks | The top level is a short ordered sequence, so a journey fits. Sizes range 16x, so use length, not area. |
| W1 has 3 releases (W1a, W1b, W1c) | W1 needs stepping stones of its own. |
| A wave holds 5 to 46 epics from up to 10 plans ("products") | A wave view must group by product and must not show 46 equal boxes at once. |
| Epic-to-epic dependency links inside a wave: W1 99, W2 54, W3 39, W4 40, W5 3, W6 41 | Drawing every link is a hairball. Show links on demand, and draw only the longest chain by default. |
| Longest task chain inside a wave: W1 32 steps, W5 23 steps | An epic's tasks need an ordered "step 1, step 2" list, not a free graph. |
| 64 tasks are the owner's ("Owner" agent); W0 is 16 of them, W1 has none | "Your tasks" is a real filter, and W0 is the owner's next action. |
| No task has a status or a date; durations are only estimates | Progress means **review** progress (Approve, Change, Question). A Gantt chart would invent dates. |

The reader's questions, in order: *What is the big picture? What do I do first? What does this part need, and what does it unlock? Where am I?*

## 2. Principles and sources

| # | Principle | Why it matters here | Source |
|---|---|---|---|
| P1 | One idea per view; little on screen at once | Working memory is the scarce resource. ADHD shows large working-memory deficits in children and moderate ones in adults. | Cowan, *The magical number 4 in short-term memory*, Behavioral and Brain Sciences 24(1), 2001, https://doi.org/10.1017/S0140525X01003922 ; Martinussen et al., meta-analysis of working memory in ADHD, J. Am. Acad. Child Adolesc. Psychiatry 44(4), 2005, https://pubmed.ncbi.nlm.nih.gov/15782085/ ; Alderson et al., ADHD and working memory in adults, Neuropsychology 27(3), 2013, https://pubmed.ncbi.nlm.nih.gov/23688211/ |
| P2 | Cut extraneous load: visuals first, few words | Every word and line that does not carry the message costs capacity. | Sweller, *Cognitive load during problem solving*, Cognitive Science 12(2), 1988, https://doi.org/10.1207/s15516709cog1202_4 ; Mayer and Moreno, *Nine ways to reduce cognitive load in multimedia learning*, Educational Psychologist 38(1), 2003, https://doi.org/10.1207/S15326985EP3801_6 ; Whitenton, NN/g *Minimize Cognitive Load to Maximize Usability*, 2013-12-22, https://www.nngroup.com/articles/minimize-cognitive-load/ |
| P3 | Overview first, zoom, then details on demand | The reader sees the whole, then chooses one part. | Shneiderman, *The Eyes Have It*, IEEE Symposium on Visual Languages, 1996, https://drum.lib.umd.edu/handle/1903/466 ; Nielsen, NN/g *Progressive Disclosure*, 2006-12-03, https://www.nngroup.com/articles/progressive-disclosure/ |
| P4 | Clear "you are here" and "what's next"; let users go back | People with attention difficulties need signposts to regain context after a distraction. | W3C COGA, *Making Content Usable for People with Cognitive and Learning Disabilities*, Working Group Note, 2021-04-29, https://www.w3.org/TR/coga-usable/ (objectives "Help users focus", "Help users find what they need"; patterns "Make each step clear", "Let users go back", "Avoid too much content"; persona Yuki, who has AD(H)D) |
| P5 | Strong, consistent colour and icons; never colour alone | Recognition beats recall; colour needs a second cue. | Nielsen, NN/g *10 Usability Heuristics* (no. 6 *Recognition rather than recall*, no. 8 *Aesthetic and minimalist design*), 1994, reviewed 2024-01-30, https://www.nngroup.com/articles/ten-usability-heuristics/ ; WCAG 2.2 SC 1.4.1 Use of Color, W3C Recommendation 2024-12-12, https://www.w3.org/TR/WCAG22/ ; COGA pattern "Use icons that help the user" |
| P6 | Encode size by length or count, not area | Position and length are judged far more accurately than area. | Cleveland and McGill, *Graphical Perception*, JASA 79(387), 1984, https://doi.org/10.1080/01621459.1984.10478080 |
| P7 | Show links on demand; keep node-link views small | Above about 20 nodes, node-link diagrams lose on most tasks; they still win at path finding. | Ghoniem, Fekete and Castagliola, *A comparison of the readability of graphs using node-link and matrix-based representations*, IEEE InfoVis 2004, https://doi.org/10.1109/INFVIS.2004.1 |
| P8 | Motion only to explain, and it can be turned off | Animated transitions help people follow a change of view. Motion from interaction must be possible to disable. | Heer and Robertson, *Animated Transitions in Statistical Data Graphics*, IEEE TVCG 13(6), 2007, https://doi.org/10.1109/TVCG.2007.70539 ; WCAG 2.2 SC 2.3.3 Animation from Interactions |
| P9 | Immediate feedback and a visible sense of progress | Delay aversion is a core motivational trait in one ADHD pathway. Visible progress raises effort as the goal nears. | Sonuga-Barke, *Psychological heterogeneity in AD/HD: a dual pathway model*, Behavioural Brain Research 130, 2002, https://doi.org/10.1016/S0166-4328(01)00432-6 ; Kivetz, Urminsky and Zheng, *The goal-gradient hypothesis resurrected*, J. Marketing Research 43(1), 2006, https://doi.org/10.1509/jmkr.43.1.39 ; NN/g heuristic no. 1 *Visibility of system status* |
| P10 | Low choice overload; large, reachable targets; visible focus | Fewer options at once; every control works by keyboard. | WCAG 2.2 SC 2.5.8 Target Size (Minimum, 24 by 24 CSS px), 2.4.7 Focus Visible, 1.4.10 Reflow; COGA "Make it easy to find the most important actions" |

One tension: NN/g advises at most two disclosure levels. This view has three zoom levels (big picture, wave, epic) plus a task card. Each level is a place, not a hidden option, and the breadcrumb and the mini journey always show where you are, which addresses the confusion that advice warns about (P4).

## 3. Candidates compared

Scores: 2 = strong, 1 = partial, 0 = weak.

| Representation | One idea | Visual first | Colour and icons | Progressive disclosure | You are here / next | Short labels | Calm motion | Low choice | Feedback and progress | Total | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A. Journey of waves (metro line) | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | 2 | **17** | **Level 0.** Seven stops and one direction answer "what first, what next" at a glance. Alone it has no detail. |
| B. Zoomable canvas (semantic zoom) | 2 | 2 | 2 | 2 | 1 | 2 | 1 | 1 | 1 | **14** | **The frame.** Zooming in is the disclosure (P3). Free pan and zoom loses place, so use fixed zoom stops with a breadcrumb. |
| C. Swimlanes over waves (products by waves) | 0 | 1 | 1 | 0 | 1 | 1 | 2 | 0 | 1 | 7 | Rejected for the top level: 19 plans by 7 waves is 133 cells. **Kept inside one wave**, as product lanes by time steps. |
| D. Full dependency graph, focus mode | 0 | 2 | 1 | 1 | 0 | 1 | 1 | 0 | 1 | 7 | Rejected as a whole: 888 nodes (P7). **Kept as focus mode** on the small views: hover or select a box, and its links appear while the rest dims. |
| E. Treemap of effort ("building blocks") | 1 | 2 | 2 | 1 | 0 | 1 | 2 | 1 | 0 | 10 | Rejected as layout: area is hard to judge (P6), and a treemap has no order. **The idea is kept**: one small square per task, so size is a count. |
| F. Sankey from plans to waves | 0 | 1 | 1 | 0 | 0 | 1 | 2 | 0 | 0 | 5 | Rejected: about 60 ribbons, and it answers "where did plan 09 go", not "what do I do". |
| G. Progress journey with milestones | 2 | 2 | 2 | 1 | 2 | 2 | 2 | 2 | 2 | 17 | Same family as A. **W1's three releases become stepping stones.** |
| H. Card stacks | 1 | 0 | 1 | 2 | 0 | 0 | 2 | 1 | 1 | 8 | Rejected: cards are text, and they hide connections. **Kept for one task**: the task card. |
| I. Gantt or timeline | 1 | 2 | 1 | 0 | 2 | 1 | 2 | 1 | 1 | 11 | Rejected: the data has no dates or durations. Drawing bars would invent them. |
| J. Now, Next, Later board | 2 | 1 | 1 | 1 | 2 | 2 | 2 | 2 | 1 | 14 | Folded in: inside a wave, columns are "Step 1 (starts first)", "Step 2" and so on. That is the same idea with real dependency depth. |

## 4. The choice: a journey you can zoom into

A journey (A, G) with fixed zoom stops (B). Inside a wave, product lanes by time steps (C, J), drawn as building blocks (E). Links appear in focus mode (D). One task opens as a card (H).

- **Level 0, the big picture.** Seven stops on one screen, left to right on desktop and top to bottom at 400 px. Each stop has its colour, an icon, a 2 or 3 word name, one plain line, and its task count as a bar (length, P6). Arrows show the order. W0 "Your decisions" carries a **Start here** badge. Under the stops, one review progress line (P9). Hovering or focusing a stop draws arcs to the waves it needs and unlocks, with link counts, and dims the rest.
- **Level 1, inside a wave.** A mini journey at the top shows "you are here" (P4). Product lanes run down; dependency steps run across. Each epic is a box with a 2 to 5 word label and one square per task (orange squares are yours). The longest chain inside the wave is always drawn and numbered. All other links appear only in focus mode (P7). W1 shows its three releases as stepping stones first (W1a is the default, as "what's next"). W0, which holds only owner tasks, shows the 16 decisions directly.
- **Level 2, inside an epic.** The tasks on a vertical line of numbered steps (step = dependency depth). Focus mode marks what a task needs and what it unlocks. A click opens the **task card**: what it does in one line, waits for, unblocks, repo, "You" for owner tasks, and *Full details*, which goes to the GitHub-style issue page.
- **Your tasks** is one toggle in the toolbar. It keeps only the owner's 64 tasks, at every level.
- **Review controls.** Each wave and epic has small Approve, Change and Question buttons and a Comment button, on the same `/api/reviews` store and ids (`wave/W<n>`, `plan/key`) as the proposal page.
- **Motion.** One zoom: the box you click grows into the next view's header (View Transitions), and shrinks back on the way out. It is off under `prefers-reduced-motion` (P8). Nothing else moves.
- **Colour.** One hue per wave, everywhere: W0 orange (also "you"), W1 violet, W2 magenta, W3 green, W4 blue, W5 yellow, W6 grey ("later" recedes). This order passes the dataviz palette validator's adjacent-pair colour-vision checks in light and dark. Every hue also has an icon and a text label (P5). Text stays in text colours.

## 5. Honesty rules for this view

- Counts, links, steps and chains are computed from the data on load. Nothing is typed in by hand.
- Links follow `waves.json`: the 57 relaxed edges are left out, as the plan proposes. The task card says when a relaxed link was removed.
- W1 releases are the dependency closures that `vitalik/tool/milestones.ts` defines. The generator writes them into `proposal.json`. The view shows W1 tasks only; W0 owner tasks that a release needs appear as "+N of your decisions".
- "Progress" is review progress only. No task has a build status.
- Wave names, goals and the short epic labels are one-line paraphrases of `vitalik/plan.md` and the plans. The epic lines come from `proposal.json`.

## 6. Checklist used for the self-critique

1. Level 0 fits one screen at 1280 by 800 and at 400 by 800 with no scrolling.
2. Each view has one question: the order (L0), how a wave unfolds (L1), the steps of one epic (L2).
3. Labels have 2 to 5 words; summaries are one line; no paragraph is longer than two lines.
4. A wave hue means the same wave on every level; the owner's colour and icon mean "you" everywhere.
5. Overview first; a click zooms in; links and details appear on demand.
6. The breadcrumb, the mini journey and **Start here** are always visible.
7. Motion: one explanatory zoom, disabled under reduced motion.
8. Choice: at most about 12 boxes at a time at the start of a view; W1 opens on one release.
9. Feedback: a verdict click changes the button at once, and the progress line counts it.
10. Accessibility: keyboard (Tab, arrows, Enter, Esc, `y`), visible focus, accessible names, 24 px targets, light and dark, 400, 700 and 1280 px without horizontal scroll.

## 7. Self-critique results (2026-12-08)

`bun scripts/shoot-map.ts http://127.0.0.1:4180/` runs against a test server (`REVIEWS_FILE` set to a scratch file). It renders 10 views at 400, 700 and 1280 px, light and dark, into `shots/map-*.png`. It fails on console errors, page exceptions, horizontal overflow, or a big picture taller than 800 px. It also checks a review round trip, the zoom transition and the keys.

| # | First render | Fix |
|---|---|---|
| 1 | The big picture needed scrolling at 400 px (983 px) and 700 px (851 px). | The older-page links moved into the toolbar. The rows are tighter. On phones the unit ("tasks") is visually hidden and the progress bars are dropped, so the stops fit in 800 px at every width. |
| 2 | In a wave, every epic landed in "Step 1": the first task of nearly every epic has no blocker. | A box sits in the step of its median task depth, so steps show where the bulk of the work falls. |
| 3 | W0 decisions showed "The owner has done what task C0.14 asks…", because those titles are only "Owner task". | Written 2 to 5 word labels for the 16 W0 decisions. Other owner tasks show the first sentence of their note. |
| 3 | The task card repeated the title as "what it does". | The Outcome sentence that repeats the title is dropped. |
| 5 | Inside an epic, fading meant two things: "not in this release" and "not linked to the focus". | Only focus mode fades. Tasks outside a chosen release are dotted, and only when a release was picked. |
| 8 | Four review buttons on each of 13 or more boxes made too many choices. | On pointer screens they appear on hover or focus, or once a verdict is set. On touch screens they always show. |
| 6 | The toolbar was squeezed into the left column when a card was open. | The toolbar spans the page; the card sits beside the content only. |
| 1 | Link counts on the focus arcs overlapped at narrow widths. | Each count sits next to the other wave, not at the middle of the arc. |

Still true after the fixes: the W1 release counts are 64, 145 and 53 W1 tasks, plus 6 and 10 W0 decisions. plan.md says W1c has 62. The dependency closure gives 63, including W0. The generator warns about it.
