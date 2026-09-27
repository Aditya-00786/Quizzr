---
version: 1
slug: "src-ui"
primary_target: "src/ui"
related_targets: []
---

Scope: every Quizzr surface (student phone join + live session + history, staff admin, live control, projector). Visitor mode: Operate. Replacement world; the old grey-card/indigo look is anti-reference.

Audience and job: students answering under a countdown one-handed; staff running a session in front of a room; a room reading a projector from 15 m.

Constraints: clean and minimal; not generic SaaS; not austere/clinical; WCAG AA; question >=44px and options >=32px on the projector; phone bundle 250 KB gz.

## Direction contract

THESIS: A session is a departure on a station indicator board: one board read by a whole hall at once. Refuses the category default of white cards, rounded option tiles and an indigo button.

OWN-WORLD: Matte black board (#0d0c0a) with slightly raised panels, ruled rows and fixed columns, no cards-with-shadows. Amber LED (#ffb200) is the only accent: live state, codes, clocks, the primary action. Warm white (#f3efe6) for prose; green LED for right, red LED for wrong, always with an icon and a word. Doto dot-matrix only for codes, numbers, clocks and the wordmark at >=20px; Barlow / Barlow Semi Condensed for everything read. Option letters sit in fixed LED cells: hollow unchosen, lit chosen, green/red after reveal. Questions are stops on one line: delivered dim, current lit, upcoming hollow.

STORY: Students recognise the board at a glance, know which stop they are at and what state they are in, and act with one thumb. Staff see the same board with more rows.

FIRST VIEWPORT: Student phone mid-question: amber header row with course code and quiz title, stop line, amber dot-matrix countdown at top right; four full-width option rows with LED letter cells; a full-width amber Submit bar in the thumb zone, disabled until an option is lit.

FORM: Station indicator board, own list position 4 of 7, seed key b3cede7a. Raises: character roll as the single motion grammar (split-flap); questions as stops (transit); tabular numerals everywhere (darkroom); one monumental grotesk owning the projector question (alphabet storm).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
