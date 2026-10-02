---
version: 1
slug: "src-ui"
primary_target: "src/ui"
related_targets: []
---

Scope: every Quizzr surface (student phone join + live session + history, staff admin, live control, projector). Visitor mode: Operate. Replacement world: the Station Indicator Board world (black board, amber LED, dot-matrix) is retired and is now anti-reference, as is the grey-card/indigo admin template.

Audience and job: students answering under a countdown one-handed; staff running a session in front of a room; a room reading a projector from 15 m.

Constraints: not generic SaaS; not childish; bold, colourful and mature; WCAG AA; question >=44px and options >=32px on the projector; phone bundle 250 KB gz. User pinned the direction from a gallery of ~25 explored worlds (the bau-* boards on the Design Directions canvas are the reference). Staff screens get the full Bauhaus treatment too (user's answer). Motion is shape-led, numbers simply change (user's answer).

## Direction contract

THESIS: A quiz is a Bauhaus composition: primary shapes and heavy black rules organise every screen, and each answer letter owns one shape and one colour everywhere it appears. Refuses the category default of rounded white cards, soft shadows and one brand-blue button.

OWN-WORLD: Warm paper ground (#f1efe9), black ink (#151515), red, blue and yellow as the only colours, each with a job. Jost, geometric, set heavy and uppercase for heads, numbers and buttons. Option letters are shapes: A circle red, B square blue, C triangle yellow, D diamond black; outlined when idle, filled when chosen or correct. Structure is 3px black rules and 8–10px black bars, square corners everywhere, no shadows. Large flat circles, squares and triangles anchor the composition at the edges. Progress is a row of squares: delivered black, current red, upcoming hollow. The clock is a red disc.

STORY: Students read the shape of their answer before its text, always know their state (choosing, submitted, waiting, right, wrong) in a word and an icon, and act with one thumb. Staff see the same grammar with more rows.

FIRST VIEWPORT: Student phone mid-question: small caps course line at top, a huge black "Q3" with the progress squares beneath, a red disc countdown top right, four full-width option rows ruled in black with their letter shapes, the chosen row inverted to black, a full-width blue Submit bar in the thumb zone, disabled until a shape is filled.

FORM: Bauhaus (the user's pinned choice; it beats the roll), seed key a0f56cd1. Raises: one fixed colour language where each hue means exactly one thing, never decoration (orienteering map); one geometry family drives layout, letters and state together (guide map).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
