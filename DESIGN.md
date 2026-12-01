---
name: Quizzr
description: Live in-class quizzing, composed as a Bauhaus poster that a whole hall reads at once.
colors:
  paper: "#f1efe9"
  ink: "#151515"
  ink-muted: "#5f5b54"
  ink-faint: "#6f6a62"
  line: "#d9d5cc"
  surface-raised: "#e7e3da"
  surface-field: "#fbfaf6"
  live-red: "#c62f24"
  live-red-hover: "#a8261c"
  live-red-wash: "#f6d8d3"
  shape-red: "#e03a2f"
  action-blue: "#2455a4"
  action-blue-hover: "#1c4688"
  action-blue-wash: "#dbe3f0"
  shape-yellow: "#f2b91d"
  warn-text: "#7a5600"
  warn-wash: "#f8e6b0"
typography:
  # Shared reading and label steps (all surfaces)
  label:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 700
    lineHeight: 1.33
    letterSpacing: "0.16em"
  field-label:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    letterSpacing: "0.12em"
  button:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 700
    letterSpacing: "0.14em"
  body-sm:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.625
  body:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  body-lg:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  body-strong:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.375
  label-lg:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    letterSpacing: "0.16em"
  headline:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 800
    lineHeight: 1.25
    letterSpacing: "-0.005em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
  # Phone (student join, session, history)
  phone-option:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 500
    lineHeight: 1.375
  phone-row-numeral:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  phone-verdict:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 900
    lineHeight: 1
  phone-state-head:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 900
    lineHeight: 1.25
  phone-section-head:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 900
    lineHeight: 1
  phone-podium-third:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  phone-stat-numeral:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  code-cell:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 900
    lineHeight: 1
  phone-podium-second:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  phone-podium-first:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  # Display heads (phone and staff)
  display-sm:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  display-section:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "44px"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  display:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "52px"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  display-section-lg:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "56px"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  display-lg:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "64px"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  display-xl:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "96px"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  # Staff numerals (counts, codes, standings)
  numeral-sm:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  numeral-code:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "0.08em"
  numeral-md:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  numeral-lg:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "64px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  numeral-xl:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "96px"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  numeral:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "4.5rem"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  code-hall:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "140px"
    fontWeight: 900
    lineHeight: 1
  # Projector (1920x1080 hall board; floors: question 44px, options 32px)
  projector-label:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.375
    letterSpacing: "0.16em"
  projector-label-lg:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 700
    lineHeight: 1.375
    letterSpacing: "0.16em"
  projector-caption:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    letterSpacing: "0.16em"
  projector-option:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "2.125rem"
    fontWeight: 500
    lineHeight: 1.25
  projector-leader-name:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 700
    lineHeight: 1.25
  projector-status:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 700
    letterSpacing: "0.16em"
  projector-stats-question:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 500
    lineHeight: 1.375
  projector-question-fit-long:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "4.25rem"
    fontWeight: 900
    lineHeight: 1.1
    letterSpacing: "-0.01em"
  projector-question:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "4.5rem"
    fontWeight: 900
    lineHeight: 1.08
    letterSpacing: "-0.01em"
  projector-question-fit-mid:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "5.25rem"
    fontWeight: 900
    lineHeight: 1.08
    letterSpacing: "-0.01em"
  projector-podium-third:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "7rem"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  projector-display:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "6rem"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  projector-question-fit-short:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "6.5rem"
    fontWeight: 900
    lineHeight: 1.05
    letterSpacing: "-0.01em"
  projector-numeral-xl:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "7rem"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  projector-section:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "7.5rem"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  projector-headline:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "8rem"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  projector-qnum:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "9rem"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  projector-qnum-hero:
    fontFamily: "Jost Variable, Jost, Futura, Century Gothic, system-ui, sans-serif"
    fontSize: "11.25rem"
    fontWeight: 900
    lineHeight: 0.9
    letterSpacing: "-0.02em"
rounded:
  none: "0px"
  circle: "9999px"
spacing:
  xs: "8px"
  sm: "16px"
  md: "24px"
  lg: "32px"
  xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.paper}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 20px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.action-blue-hover}"
  button-primary-thumb:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "0 24px"
    height: "64px"
    width: "100%"
  button-accent:
    backgroundColor: "{colors.live-red}"
    textColor: "{colors.paper}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    height: "44px"
  button-accent-hover:
    backgroundColor: "{colors.live-red-hover}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.none}"
    padding: "0 20px"
    height: "44px"
  button-secondary-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  input:
    backgroundColor: "{colors.surface-field}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "8px 12px"
  badge-neutral:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "2px 8px"
  badge-warn:
    backgroundColor: "{colors.shape-yellow}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "2px 8px"
  badge-live:
    backgroundColor: "{colors.live-red}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "2px 8px"
  badge-good:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "2px 8px"
  toast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "14px 16px"
  toast-warn:
    backgroundColor: "{colors.shape-yellow}"
    textColor: "{colors.ink}"
  option-row-chosen:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "12px 14px"
    height: "68px"
  code-cell-filled:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    size: "46px x 60px"
---

# Design System: Quizzr

## Overview

**Creative North Star: "The Bauhaus Poster"**

Every Quizzr screen is put together like a Bauhaus poster. Warm paper is the ground, black ink holds the structure, and only three primaries are allowed. Each primary has one job. Red is whatever is live right now: the clock, the current question, the active tab, an error. Blue is the action and the right answer. Yellow is what needs attention. Black is the frame: heavy rules, bars, code cells and the chosen row. Colour is never decoration and never stands in for a word. Big flat circles, squares and triangles sit at the edges of a composition and bleed off the frame. They never sit behind text someone has to read.

One geometry runs layout and state together. Answer options carry no letter, shape or colour of their own: each phone shuffles them, so anything that told one from another would name a different answer on every screen, and the option's text is the only shared reference. Progress is a row of squares. The clock is a red disc that drains. The density changes by audience and the grammar stays the same. The phone gets one huge question number, four full-width ruled rows and a blue bar under the thumb. The projector gets the same pieces at hall scale. Staff get the same grammar with more rows.

Motion follows one law: shapes move and numbers just change. Fills crossfade, squares take their colour, the disc drains and the three loading shapes fill one after another. Digits swap in place and never tick, slide or roll. The world is bold and mature. It refuses the category default of rounded white cards, soft shadows and one brand-blue button. It also refuses the retired dark indicator-board look (black board, amber LED, dot-matrix type).

**Key Characteristics:**
- Warm paper ground, black ink, and red / blue / yellow, each with exactly one meaning.
- Jost only, set heavy and uppercase for heads, numbers, labels and buttons, and plain for reading.
- Square corners everywhere. The only round things are true circles.
- Structure comes from heavy black rules and bars (2px, 3px, 6px, 8px, 10px). There are no boxes and no shadows.
- Options are text in ruled rows, marked by one plain tick box; never a letter, shape or colour per option. The circle, square and triangle stay as the brand's mark and composition.
- Shapes move, numbers change.

## Colors

A poster palette: one warm paper, one ink, and three flat primaries kept at full strength for shapes and deepened a step wherever they carry small text.

### Primary
- **Signal Red, live** (live-red): what is live now. This covers the active tab's top bar, a running section, the current-question square, the caret in a code cell, error text and danger outlines. It is deep enough to carry small paper-coloured text, so Badges and the accent button use it.
- **Poster Red** (shape-red): the full-strength red for things that carry no small text. That means the A circle and E dome, the clock disc, the current Stops square, the Lamp, the first podium step and the big composition circles.

### Secondary
- **Bauhaus Blue** (action-blue): the action and the right answer. It fills primary buttons (Submit, Join, Save), the focus ring, a chosen tick box, the right answer's bar, the second podium step, the answered meter, the correct verdict and good badges. One button colour runs across the whole product.
- **Blue Wash** (action-blue-wash): the tint behind good notices.

### Tertiary
- **Signal Yellow** (shape-yellow): attention. It fills warning badges and toasts, the C triangle, the third podium step, the drained part of the clock disc, text selection, and the reveal-state composition circle on the projector. It is never used for text on paper.
- **Ochre Text** (warn-text): yellow's job when it has to be text on paper.
- **Yellow Wash** (warn-wash): the tint behind warning notices.

### Neutral
- **Warm Paper** (paper): the ground of every surface, and the text colour on any red, blue or black block.
- **Ink** (ink): text, every structural rule and bar, the D diamond, filled code cells, the chosen option row, and the default toast.
- **Muted Ink** (ink-muted): secondary text and descriptions.
- **Faint Ink** (ink-faint): column labels and placeholders. On the projector it deepens to #55514a.
- **Hairline** (line): the 1px divider between data rows. It is decorative, so it may fall below 3:1. On the projector it deepens to #b3ada1.
- **Raised Paper** (surface-raised): row hover and empty bar tracks.
- **Field White** (surface-field): inside inputs, one shade lighter than the paper so a field reads as a hole to type into.

### Named Rules
**The One Job Rule.** Each primary means one thing on every screen: red is live or wrong, blue is act or right, yellow is attention. If a colour is added for decoration, or a hue is used outside its job, the screen is wrong.

**The Full-Strength Shape Rule.** Shapes use the full-strength primaries (shape-red, action-blue, shape-yellow, ink). Anything carrying small text uses the deepened tone (live-red, warn-text). Never tint a primary into a pastel to make it say "less". The wash tones exist only behind notices.

**The Word-and-Icon Rule.** Status is never colour alone. Every tone carries a word and a drawn icon; the right answer and the student's own say so in words ("Correct", "Your answer") as well as by colour.

## Typography

**Display Font:** Jost Variable, self-hosted via @fontsource-variable/jost (with Jost, Futura, Century Gothic, system-ui)
**Body Font:** Jost Variable (the same face)
**Label/Mono Font:** Jost for labels. ui-monospace appears only for capability names and other machine strings.

**Character:** One geometric face does everything. It shouts in black-weight capitals and reads plainly in regular weight. Tabular figures are on everywhere, so every count and rank sits in a column.

### Hierarchy
Every size below is a named step in the frontmatter. Phone and staff sizes are in px; projector sizes are in rem, which is how the hall board is built.

**Shared reading and label steps.** These are used on every surface.
- **Label** (700, 12px, 0.16em, uppercase, faint ink): column headings and row captions. **Field label** (700, 13px, 0.12em, uppercase, full ink) sits above inputs. **Button** (700, 12/13/18px for sm/md/lg, 0.14em, uppercase).
- **Body small** (14px): notice bodies and secondary staff lines. **Body** (400, 15px, 1.5, max 68ch): descriptions and reading text. **Body large** (16px): student state sentences and lead lines. **Body strong** (700, 17px): course codes, option text in history and live-control lists.
- **Large label** (700, 18px): the course code on a page head, thumb-zone button text, small wordmarks and inline codes.
- **Headline** (800, 22px, uppercase, 1.25): section titles inside a ruled section.

**Phone.**
- **Option** (500, 19px, 1.375): the text of a live option row.
- **Row numeral** (800, 20px): rank columns in board rows. **Verdict** (900, 24px, uppercase): verdict and "no answer" heads. **State head** (900, 26px, uppercase): waiting and join heads. **Section head** (900, 28px, uppercase): "Top 10" and similar heads. The 28px step is also the admin-header wordmark.
- **Podium** (800): 40px on every step. **Stat numeral** (800, 32px): results figures. **Code cell** (900, 34px): characters in a 46×60px code cell.

**Display.** 900 weight, uppercase, line-height 0.9, -0.02em.
- 40px is a page head on phones, 52px from sm up. Section names on live control are 44 / 56px. "Quiz finished" uses 56px. 64px is the admin-home head on phones. 96px is the student "Q3", the student's own final rank and the projector's closed / ended states.

**Staff numerals.** 800 weight, -0.02em, line-height 0.95. These carry the `.led` class, a legacy name that is now pure Jost.
- 20px for row counts, 24px with 0.08em tracking for join codes in live control, 26px for course counts, 64px for headline counts and standings, 96px for the largest. 4.5rem is the hall-scale count. 140px is the projector join-code cell.

**Projector.** Laid out on a 1920×1080 board and read from 15m; the board is scaled as one piece to the window, so a 1280×720 projector shows the same layout smaller, never a cramped one. It takes the screen's shape instead of letterboxing: at least 1920×1080, growing in the longer direction (1920×1200 on a 16:10 laptop), so it always fills the screen. The floors are a 44px question and 32px options.
- Labels (700, 0.16em, uppercase): 1.5rem for meta lines, 1.75rem for captions and leaderboard rows, 2rem for between-question captions, 2.5rem for the loading / status word.
- **Option** 2.125rem. **Leader name** (700) 2.25rem. **Stats-view question** (700, ink) 4.25rem: the question repeated above the distribution, taking the height the answers leave and stepping down to fit, to a 36px floor. The open question steps down the same way from its length-based size, to the 44px floor, and is centred in its space without ever rising past the header.
- **Question** (900, uppercase) is fitted to its length. 6.5rem up to 90 characters, 5.25rem up to 170, 4.25rem up to 300, and 4.5rem is the base `projector-q` scale.
- **Display:** 6rem for the lobby head, 7.5rem for the section name, 8rem for headline states. The question number in the header is 9rem, or 11.25rem when the header is hero-sized.
- **Numerals:** 7rem for the joined count (in live-red) and for every podium step.

### Named Rules
**The One Face Rule.** Jost is the only typeface. The `cond` and `led` font aliases resolve to it and exist only so older class names keep working. Don't add a second display face.

**The Capitals Speak Rule.** Anything that names an action, a state or a column is set bold uppercase and tracked (0.12 to 0.16em). Anything that is read (questions, options, descriptions) is set in sentence case.

## Layout

The admin frame has no side chrome: a 72px header, then content. Content sits in a centred container of up to 72rem with 24px side padding, rising to 40px from sm up. Navigation tabs sit on a 3px black base rule. Spacing follows Tailwind's 4px scale. The steps you see most are 8 and 16px gaps inside controls and 24 and 32px between blocks, with 32px under page heads. Data tables use explicit grid columns that collapse to two columns below md.

The student phone is one column with 24px gutters. The option list bleeds 14px into the gutters, and the Submit bar is sticky at the bottom, respecting the safe-area inset. The projector is a full-viewport stage: a header row with a 10px-tall black bar under it, the question and answers, and a 10px black rule above the footer. The clock's slot is reserved whenever the header is hero-sized, so nothing shifts when a question opens. Breakpoints are Tailwind's defaults (sm 640, md 768, lg 1024).

## Elevation & Depth

The system is flat and has no shadows at all. Depth comes from ink: a section starts at a heavy black rule, the chosen row inverts to solid black, and a toast is a solid block of black or yellow rather than a floating card. Hover lifts nothing. It only shifts the fill (paper to raised paper, outline to solid ink).

### Named Rules
**The Rule-Not-Box Rule.** A section is marked off by a 3px black rule across its top (`.card`), not by a border box or a raised panel. Heavier bars mean bigger divisions: 3px for sections, 6px for the active tab and the correct row on the projector, 8px for live control and join blocks, 10px for the projector frame.

## Shapes

The corners are square. The radius token for cards is 0, and inputs and buttons are explicitly square. The only round things are true circles: the A option, the Lamp, the clock disc and the composition circles. The shape vocabulary is fixed. Option shapes are drawn as 3px-stroke SVG paths with mitred joins. Composition shapes are flat fills with no stroke, in four kinds: circle, square, triangle, and quarter-circle. Icons are drawn SVG at a 2.5 stroke with square caps and mitred joins, sized to 1em, so they sit with the rules.

## Components

### Buttons
Bold, spaced capitals on a flat block. A button is a sign that names its action.
- **Shape:** square (0px). Heights are 36, 44 and 64px for sm, md and lg.
- **Primary:** Bauhaus Blue fill with paper text. The lg size is the full-width thumb-zone Submit or Join.
- **Accent:** Signal Red fill, only for the rare screen whose composition is red.
- **Secondary:** a 3px ink outline with ink text. On hover it inverts to solid ink with paper text.
- **Ghost:** ink text with a 2px underline offset by 4px. On hover it gets a raised-paper fill.
- **Danger:** a 3px live-red outline with red text. On hover it fills red.
- **Hold** (live control's Pause): a 3px Signal Yellow outline with ink text. On hover it fills yellow.
- **Stop** (live control's End session): a 3px Poster Red outline with ink text. On hover it fills red and the text stays ink.
- **Hover / Focus / Disabled:** colour transitions run 150ms. Focus is a 3px blue ring with a 2px paper offset, on every element. Disabled drops to 40% opacity.

### Chips
- **Badge:** a flat printed bar (2px by 8px padding), 12px bold uppercase at 0.14em. Neutral is a 2px ink outline. Good is solid blue, warn is solid yellow with ink text, and bad and live are solid red. Every badge keeps its word.

### Cards / Containers
- **Corner Style:** square.
- **Background:** transparent, so the paper shows through.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** only a 3px ink rule across the top.
- **Internal Padding:** the header is 20px by 16px. The title is a 22px headline, with a muted 15px description under it.

### Inputs / Fields
- **Style:** a 2px ink border on a Field White fill, square, 15px text, 8px by 12px padding. Selects use a drawn square-cap chevron.
- **Focus:** the border turns blue and a 2px blue ring is added.
- **Error / Disabled:** errors are 13px semibold live-red text with a drawn cross icon under the field. Disabled is 60% opacity with a not-allowed cursor.

### Navigation
Tabs are 15px bold uppercase at 0.12em, sitting on a 3px ink base rule with 32px gaps. The active tab carries a 6px Poster Red bar across its top edge and full ink text. Inactive tabs use muted ink and turn to ink on hover. On phones the tab row scrolls horizontally with the scrollbar hidden, and the active tab scrolls itself into view.

### Notices and Toasts
Notices are flat wash blocks (blue, yellow or red wash), or a 3px ink outline for neutral. Each leads with its drawn icon. Toasts sit top right as solid blocks: black for a fact, yellow for a warning. They have no shadow.

### Tick Box
The one marker an answer option has, the same on every row: a square, 30px on a phone and 44px from lg. Idle is a 3px ink outline; chosen fills it Bauhaus Blue with a paper tick, crossfading over 200ms on cubic-bezier(0.16, 1, 0.3, 1). There used to be a lettered shape per option (A a red circle, B a blue square…); it went because options are shuffled per student, so "the answer is C" or "the triangle" named a different option on every phone and on the projector. Distribution bars are ink, the right answer's Bauhaus Blue: colour marks right, never which option is which. Lists of courses and quizzes keep a small solid circle, square or triangle in turn as decoration (Row Mark), with no letter.

### Option Rows (signature)
These are full-width rows ruled with 3px ink lines, at least 68px tall, rather than floating tiles. Choosing an option inverts its row to solid ink with paper text and ticks its box. Under the Submit button a line says the choice can change until Submit, and is submitted for the student if time runs out first; when that happens, the answer screen says so in a muted line with an info icon under the verdict. On the projector reveal, the correct row gets a 6px top rule, black-weight text and the word "Correct" with a check. Other rows keep a 2px rule.

### Stops (signature)
Progress is a row of squares: delivered questions are solid ink, the current one is Poster Red, and upcoming ones are hollow ink outlines. The md size is 16px squares with a 2.5px border. The lg size is 28px squares with a 3px border. A square that changes state crossfades over 300ms.

### Clock Disc (signature)
The outer ring is Poster Red (ink is the alternative tone) and drains clockwise to Signal Yellow through a conic gradient as time runs out. The inner disc is Signal Red (live-red), because it carries the paper text: the seconds as a 900-weight numeral at 45% of the disc and a spaced "SEC" label at 8.5% of the disc, never below 12px. It is 128px on the phone and larger at hall scale.

### Code Cells
A code is shown one character to a square cell. Filled cells are solid ink with paper characters. Empty cells are an ink outline. The cell taking the next character is outlined in red with a red caret bar. Cells are 46×60px with 3px borders, or 150×190px with 6px borders and 140px characters on the projector.

### Pedestal
The top three stand on solid blocks in the order of the answer shapes: first Poster Red, second Bauhaus Blue, third Signal Yellow, with the rank numeral at the top of each in paper (ink on yellow). Heights follow the podium ratio 1 : 0.72 : 0.55, ordered second, first, third, and the steps stand on one ink base rule exactly as wide as they are (10px on the projector, 6px on the phone). Names and scores sit above each block and wrap rather than truncate. Steps are 22rem wide and up to 26rem tall on the projector, 6.5rem wide and up to 7.5rem tall on the phone; the remainder of the board are ruled rows beside (projector) or below (phone) the pedestal.

### Lobby
The left third is a Bauhaus Blue field with the section name; the join code is six ink cells; the QR code is 520px (about 16px a module) dark on paper, with a two-module quiet zone inside a 6px ink frame, so it scans from the back rows. The joined count is a 7rem live-red numeral above "joined" in ink, under a 10px rule.

### Sign-in
The framed sheet, the same object on a phone and a laptop. The composition fills the screen and bleeds off its corners: a Poster Red circle off the top right, a Bauhaus Blue square off the bottom left and a Signal Yellow triangle standing near the bottom right (300, 200 and 150×130px on a phone; 640, 380 and 300×260px from lg up). The sign-in is one sheet laid over it: field white inside a 6px ink frame, the wordmark with its mark at the head (32px, 64px from lg up), the tagline, a heavy ink rule, then the form. The sheet is centred in the first screen the browser shows (100svh, the height with the toolbars out, falling back to 100vh), once, on opening; after that it grows downward only. The circle stays at the top of the page, and the square and triangle ride on a band under the sheet's bottom edge, so when the sheet grows (the dev sign-in, a long notice) they move down with it rather than being covered. Where a shape and the sheet overlap, the shape is underneath. On a phone the sheet runs the width with a 20px gutter and the shapes scale with the screen height, capped at the sizes above; from lg up the sheet is 560px wide. The not-authorised and wrong-domain screens use the same sheet. Under the Google button and the domain line, after a hairline, one quiet 14px line leads to the other door: "Teaching a course? **Staff sign in →**" on the student page, "Here to take a quiz? **Student sign in →**" on the staff one, the action in bold ink with the link underline. It is there only before signing in, and not on a join link (that page is about one quiz); never a Student/Staff toggle, because both doors are the same sign-in and the choice grants nothing. Google's own screens open in a popup over the sheet, so the sheet keeps its own Bauhaus button and the page never leaves; closing the popup is a choice, so it shows nothing. A session that lapsed (its maximum age of 12 hours on staff pages or 7 days elsewhere, never mid-quiz; or refused by the server) is told apart from a sign-out: a Signal Yellow warn notice between the line and the button, "Your session expired", names the account in bold and signs back in as it, with a quiet "Use another account" under it. A deliberate sign-out forgets the account, so the next person sees no notice and gets Google's account picker.

### Student screens on a laptop
From lg up the student surfaces stop being a phone column. Joining (the code entry, joining, the errors on the way, requesting access) uses the sign-in's framed sheet over the full composition, so signing in and joining read as one place. The quiz becomes a full-width board with 64px side margins: the question splits into two columns (the question number at 144px, its squares and a 200px clock on the left; the options as 96px rows with 44px tick boxes and Submit on the right, no longer pinned to the bottom); the verdict and own-rank bands run edge to edge, with the question and the room's answers side by side under the verdict and the pedestal (15rem steps) beside the remaining places on the leaderboard; waiting, paused, submitted and finished states scale up in place. Phones are unchanged. When the question has an explanation, the answer screen adds it at the same moment the projector does: on a phone after the room's answers (so it follows the correct one it explains), on a laptop under the question in the left column. It sits behind a 6px Signal Yellow left bar with a spaced 12px (13px from lg) "Explanation" label, text 16px (18px from lg), and never appears while a question is open.

### Student dashboard and rejoin prompt
"Your courses" (`/me`) is the same ruled board as the professor's course list: one 3px-ruled row per course with a row mark (a solid circle, square or triangle in turn), the code, the course name, the student's section, a count of quizzes and their standing (or "Not published"), columns centred from md up and stacked on a phone. A row opens the course (`/my/:courseId`): the code and section in action blue over the course name in display capitals, the quizzes as 3px-ruled rows (title, date, rank in section, flags as badges, correct out of counted as a numeral) beside a 3px-framed standing panel that carries the dropped-quiz explanation, and the published top 10 under it. Signing in still opens the join page; the courses are linked from it and from "Quiz finished".

Once results are visible (published, or live standings), each quiz the student sat links to its breakdown (`/my/:courseId/quizzes/:quizId`): the quiz title in display capitals, a 3px-ruled summary of correct out of counted, rank in section and voids, then every question asked as its own 3px-framed field-white card, 24px apart, with a verdict badge (Correct, Incorrect, Not answered, Voided) and its options, unlettered, in the order that student saw them. Inside a card the options are divided by hairlines only; the correct option sits on the blue wash and a wrong pick on the red wash, each with an ink label ("Correct answer", "Your answer", the cross in red) that drops under the option text on a phone. Before publishing the row says the breakdown follows. A question with an explanation shows it under its options, behind a 6px Signal Yellow left bar with a spaced "Explanation" label: the same words the room saw on the projector, in full.

When a student who joined a session that is still running returns, a dialog offers it back: a 6px-framed field-white sheet over an ink scrim, a lamp and "In progress" or "Waiting to start", "You're still in a quiz" in display capitals, then the quiz title, the course code and name, and the section under a 3px rule. Rejoin quiz (primary, focused) and Not now (ghost; Escape too), which holds for that session in that tab.

### Projector answer screen: the explanation
When the author wrote an explanation, the answer screen (and only it: the explanation gives the answer away) adds a band under the answer rows, above the answered meter: a 6px Signal Yellow top rule, "Explanation" in 1.75rem spaced capitals, then the text at 2.75rem, stepped down to fit and never below 32px, the options' floor. The answer rows tighten from 5.5rem to 4.75rem to make room. When the board is full the priority is fixed: the answers keep their rows, the question keeps two lines at its floor, and the band gives way; past its floor it is cut at the bottom and the last line fades, so it reads as continuing. A sentence or two fits; the student's breakdown always has all of it.

### Question bank: spreadsheet import
Most banks arrive as Excel. In the bank editor, Import / download opens a card above the questions: one line naming the columns (Question, Option A, Option B, Option C to F if needed, Correct, Time (seconds), Explanation), the downloads (Blank template, and These N questions; each Excel, with CSV as a ghost alternative), then a 3px dashed drop zone. A chosen file becomes a ruled preview table: row number as the spreadsheet shows it, the question rendered with its maths, option count, correct letter, time. A row with problems takes the bad wash, and its question cell lists each problem with a red cross, naming the column and the fix. Badges count ready and problem rows; while any row is wrong a bad notice says nothing will import. Once clean, a draft that already has questions asks Add (default) or Replace, and the commit button says the outcome ("Import 12 questions", or, framed red, "Replace 8 with 12 questions"). Published versions show the downloads only. The template Excel file is just the header row, frozen and bold, with a dropdown of A to F under Correct and a 5 to 300 whole-number rule under Time. In the editor each question shows its time as a chip and its explanation under the options behind a 3px ink bar. On a course's quiz list, each quiz's line gives "about N min per section", and each section's row gives its own paper's running time in 12px under the section name, so it is plain the sections were dealt papers of about one length.

### Student focus rules
Before the quiz, a student who has joined sees "Before you start" in display capitals (44px, 96px from lg), then the standard instructions as 3px-ruled rows, each marked with one of the four shapes at 16px in the mark's order (red circle, blue square, yellow triangle, ink quarter): the question is at the front and answered here; tap then Submit, with the auto-submit; stay on this page in full screen (the line drops full screen on an iPhone, and is absent when the quiz has no rules); Do Not Disturb and the Wi-Fi. The limits are never stated. The quiz's note to students follows as a flat Signal Yellow block with a spaced "From your instructor" caption. "I'm ready" (primary, under the thumb like Submit; left-aligned from lg) says what it does beneath it: "Goes full screen and keeps your screen on." Once ready, the lobby is the usual "You're in"; out of full screen there it adds "The quiz runs in full screen" and a framed Go full screen button, and nothing is counted. A student who arrives after Start, or after a reinstatement, sees the same sheet as "The quiz has started" or "You're back in" with Return to the quiz.

Away while the rules run, with the page still in view, the quiz is covered by a paper sheet. In the 10 s grace period after Start it is calm: a 12px ink band along the top, the ink clock disc counting the grace that is left, "The quiz has started", "Go full screen before the clock runs out", and Go full screen. After the grace it is the alarm, with a 12px red band along its top edge: the red clock disc (200px, 300px from lg) counting the seconds left to come back, "You left the quiz" in display capitals, one line ("Come back before the time runs out, or you are suspended and the quiz does not count for you", then "Time is up"), and the primary Return to full screen. Back from an absence that counted, a Signal Yellow strip under the header says "You left the quiz. That was 1 of 3 allowed." (warning plainly at the last one), with a dismiss cross; it leaves after nine seconds. Suspended, the screen is a no-entry sign (a red disc barred in paper, 96px, 160px from lg), "Suspended" in display capitals, the reason as a sentence, then under a 3px rule that the quiz does not count for them now, and that if the instructor reinstates them it counts again with the answers given before. Suspended at the end, "Quiz finished" says the same in place of the place and score; the history row takes a red "suspended" badge and "—, not counted", and the breakdown a bad notice above the summary. Opened in a second tab, the newer tab is the quiz and the older one says "Open in another tab" in display capitals with a framed Use this tab button, so a forgotten tab never reports the student as gone. On live control, a suspension adds a panel above Participants under an 8px red bar: the count as a red numeral, "Suspended", and hairline rows of name, reason in 13px muted ("Away more than 10 s", "Left more than 3 times") and a small framed Reinstate button, kept after the end (reinstating then ranks the session again); Participants marks them with a red "suspended" badge. The results grid marks them the same way, with dashes for correct and points, and a bad notice above the grid says the quiz does not count for them. In quiz settings and New quiz, the rules are a checkbox ("Suspend students who leave the quiz"), the two limits as number fields, and an optional "Note to students" textarea; the quiz list states the rules in one 13px line.

### Projector full screen
Full screen is manual: the button, or F to toggle. A browser allows it only from a gesture in the page, so Open projector cannot open it full screen. Whenever it is not full screen, an ink "Full screen · F" button sits in the window's bottom-right corner, outside the scaled board; it shows on load and while the mouse moves, and fades after a few idle seconds so it does not sit over the board.

### Lamp, Wordmark, Loading
The Lamp is a 10px circle beside a state word: solid red when live, a hollow ink ring when not, so it survives greyscale. The wordmark is a red circle, a blue square and a yellow triangle followed by "QUIZZR" in black weight. Loading shows three outlined shapes (a red circle, a blue square and a yellow triangle) that fill one after another with their colour on a 1.2s loop, above a spaced uppercase label.

## Do's and Don'ts

### Do:
- **Do** give every primary exactly one job: red for live, now or wrong; blue for act or correct; yellow for attention; black for structure.
- **Do** refer to answer options by their text, everywhere a student or the room looks; never by a letter, shape or colour, because every phone shuffles them. Letters appear only where staff author a bank (the editor and the spreadsheet's Correct column), which no student sees.
- **Do** mark sections with heavy black rules (3px for sections, up to 10px for the projector frame) instead of boxes.
- **Do** set heads, numbers, labels and buttons in heavy uppercase Jost, and reading text in plain sentence case.
- **Do** pair every status colour with a word and a drawn icon.
- **Do** animate shapes (fills crossfading, squares filling, the disc draining) and let numbers simply change.
- **Do** anchor spacious screens with flat composition shapes bleeding off an edge, kept clear of readable text.
- **Do** hold the projector to at least 44px questions and 32px options, and deepen faint ink and hairlines on the projector.

### Don't:
- **Don't** round corners. The only round things are true circles.
- **Don't** use shadows, raised white cards or floating panels.
- **Don't** introduce a colour outside paper, ink and the three primaries, or tint a primary to mean "less".
- **Don't** put small text on full-strength Poster Red or on yellow-on-paper. Use the deepened tones.
- **Don't** animate digits (no rolling, ticking or sliding numbers).
- **Don't** use glyph characters (✓ ✗) for icons. Use the drawn SVG set.
- **Don't** return to the retired indicator-board look (black board, amber LED, dot-matrix type) or the grey-card, indigo-button admin template.
