---
name: Quizzr
description: Live in-class quizzing, drawn as a station indicator board read by a whole hall at once.
colors:
  board: "#0d0c0a"
  panel: "#16140f"
  panel-raised: "#1f1c16"
  rule: "#2b2721"
  rule-strong: "#6b6253"
  warm-white: "#f3efe6"
  ink-muted: "#b8b0a2"
  ink-faint: "#8f8778"
  amber-led: "#ffb200"
  amber-led-hover: "#ffc53d"
  amber-ink: "#1a1200"
  amber-wash: "#2a1f06"
  amber-unlit: "#5a4210"
  green-led: "#4fd98a"
  green-wash: "#0f2619"
  red-led: "#ff6b5a"
  red-wash: "#2c120e"
  projector-panel: "#26221a"
  projector-rule: "#4a4439"
  projector-ink-faint: "#aaa190"
  projector-amber-unlit: "#8a6414"
typography:
  led:
    fontFamily: "Quizzr Dots, ui-monospace, monospace"
    fontSize: "20px"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.02em"
    fontVariation: "'ROND' 100"
  led-cell:
    fontFamily: "Quizzr Dots, ui-monospace, monospace"
    fontSize: "22px"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.02em"
    fontVariation: "'ROND' 100"
  led-code:
    fontFamily: "Quizzr Dots, ui-monospace, monospace"
    fontSize: "34px"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.02em"
    fontVariation: "'ROND' 100"
  led-clock:
    fontFamily: "Quizzr Dots, ui-monospace, monospace"
    fontSize: "56px"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.02em"
    fontVariation: "'ROND' 100"
  led-hall:
    fontFamily: "Quizzr Dots, ui-monospace, monospace"
    fontSize: "8.5rem"
    fontWeight: 900
    lineHeight: 1
    letterSpacing: "0.02em"
    fontVariation: "'ROND' 100"
  projector-question:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "6.5rem"
    fontWeight: 600
    lineHeight: 1.05
  projector-question-min:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "3.25rem"
    fontWeight: 600
    lineHeight: 1.15
  projector-stats-question:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "2.5rem"
    fontWeight: 500
    lineHeight: 1.25
  projector-option:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "2.125rem"
    fontWeight: 500
    lineHeight: 1.25
  projector-status:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "8rem"
    fontWeight: 600
    lineHeight: 1
  headline:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "0.005em"
  verdict:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.04em"
  section-head:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
  title:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    letterSpacing: "0.01em"
  option:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.375
  body:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  secondary:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
  caption:
    fontFamily: "Barlow, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
  label:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    letterSpacing: "0.12em"
  field-label:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    letterSpacing: "0.08em"
  badge:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    letterSpacing: "0.08em"
  button:
    fontFamily: "Barlow Semi Condensed, Barlow, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    letterSpacing: "0.06em"
rounded:
  cell: "3px"
  card: "4px"
spacing:
  row-y: "16px"
  row-x: "20px"
  gutter: "24px"
  projector-inset: "64px"
components:
  button-primary:
    backgroundColor: "{colors.amber-led}"
    textColor: "{colors.amber-ink}"
    typography: "{typography.button}"
    rounded: "{rounded.card}"
    padding: "0 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.amber-led-hover}"
  button-primary-thumb:
    backgroundColor: "{colors.amber-led}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.card}"
    padding: "0 24px"
    height: "56px"
    width: "100%"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.warm-white}"
    typography: "{typography.button}"
    rounded: "{rounded.card}"
    padding: "0 16px"
    height: "40px"
  button-secondary-hover:
    backgroundColor: "{colors.panel-raised}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-muted}"
    rounded: "{rounded.card}"
    padding: "0 16px"
    height: "40px"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.red-led}"
    rounded: "{rounded.card}"
    padding: "0 16px"
    height: "40px"
  button-danger-hover:
    backgroundColor: "{colors.red-wash}"
  input:
    backgroundColor: "{colors.board}"
    textColor: "{colors.warm-white}"
    typography: "{typography.body}"
    rounded: "{rounded.card}"
    padding: "8px 12px"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.card}"
  panel-header:
    typography: "{typography.title}"
    padding: "16px 20px"
  data-row-hover:
    backgroundColor: "{colors.panel-raised}"
  badge:
    typography: "{typography.label}"
    rounded: "{rounded.cell}"
    padding: "1px 6px"
  letter-cell-idle:
    backgroundColor: "transparent"
    textColor: "{colors.amber-led}"
    rounded: "{rounded.cell}"
    size: "36px"
  letter-cell-chosen:
    backgroundColor: "{colors.amber-led}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.cell}"
    size: "36px"
  letter-cell-correct:
    backgroundColor: "{colors.green-led}"
    textColor: "{colors.board}"
    rounded: "{rounded.cell}"
    size: "36px"
  letter-cell-wrong:
    backgroundColor: "{colors.red-led}"
    textColor: "{colors.board}"
    rounded: "{rounded.cell}"
    size: "36px"
  letter-cell-muted:
    backgroundColor: "transparent"
    textColor: "{colors.ink-faint}"
    rounded: "{rounded.cell}"
    size: "36px"
  code-cell:
    backgroundColor: "{colors.board}"
    textColor: "{colors.amber-led}"
    rounded: "{rounded.cell}"
    width: "44px"
    height: "56px"
  tab-active:
    textColor: "{colors.amber-led}"
    typography: "{typography.label}"
    padding: "12px 12px"
  option-row-chosen:
    backgroundColor: "{colors.amber-wash}"
    typography: "{typography.option}"
    padding: "12px 14px"
---

# Design System: Quizzr

## Overview

**Creative North Star: "The Station Indicator Board"**

A session is a departure on a platform indicator board: one board, read by a whole hall at once. The ground is matte black, panels sit one step up from it, and structure comes from ruled rows and fixed columns rather than from floating cards. Amber LED marks the one thing that is live or actionable; everything read is warm white. The same board appears on a student's phone, the instructor's laptop and the projector. Staff see it with more rows.

The system is dense but calm. A screen asks for one thing at a time, and its hierarchy is carried by position, lit versus unlit, and the contrast between the dot-matrix face and the signage grotesk. Warmth comes from the warm white and the amber, not from decoration. The rejected look is the generic admin template (grey cards, rounded option tiles, an indigo button), which is what this world replaced.

**Key Characteristics:**
- A black board with ruled rows and fixed columns. No shadowed cards, no tile grids.
- One accent, amber LED, reserved for live state, codes, clocks and the primary action.
- Dot-matrix characters for codes, numbers, clocks and the wordmark only. Words are set in Barlow.
- A quiz is a line of stops: delivered dim, current lit, upcoming hollow.
- One motion: a changed value rolls over in its cell.
- Status is always an icon plus a word, never colour alone.
- The projector raises the quiet tones a step so they survive a daylit hall.

## Colors

A black-and-amber signal palette: warm near-black ground, warm white for reading, amber LED for what is live, green and red LED for the verdict.

### Primary
- **Amber LED** (`amber-led`): the only accent. Live state, the countdown, codes, the wordmark, the lit stop, the chosen letter cell, the active tab, the focus ring, text selection, the caret, native checkbox and radio fills, and the primary button. **Amber Hover** (`amber-led-hover`) is the primary button's hover. **Amber Ink** (`amber-ink`) is text on a lit amber field. **Amber Wash** (`amber-wash`) tints the chosen option row and accent notices. **Unlit Amber** (`amber-unlit`) is an LED that is off: hollow stops, hollow letter cells, delivered stops, the unlit lamp.

### Secondary
- **Green LED** (`green-led`, wash `green-wash`): correct. Letter cell after reveal, the Correct verdict, success notices.
- **Red LED** (`red-led`, wash `red-wash`): this student's wrong answer, errors, destructive actions, the countdown bar in its last seconds.

Warning shares Amber LED and Amber Wash. It is told apart from live by its alert icon and its word.

### Neutral
- **Board** (`board`): the page ground, input fields, code cells, the projector.
- **Panel** (`panel`): a panel one step up from the board: the option list, admin boards, cards.
- **Raised Panel** (`panel-raised`): row hover and secondary button hover.
- **Rule** (`rule`): row rules and panel borders. Decorative, so it may sit below 3:1.
- **Strong Rule** (`rule-strong`): control boundaries (inputs, secondary buttons, filled code cells, scrollbar thumb). Holds 3:1 against the board.
- **Warm White** (`warm-white`): all prose, titles and option text.
- **Muted Ink** (`ink-muted`): secondary text, field labels, ghost buttons.
- **Faint Ink** (`ink-faint`): board labels, hints, placeholders.

### Named Rules
**The One Lamp Rule.** Amber means live or actionable, and nothing else. It never decorates, and a screen never has two competing amber actions.

**The Quiet Tones Rule.** Faint ink, rule, panel and unlit amber are CSS variables. The `.projector` wrapper raises each a step (`projector-ink-faint`, `projector-rule`, `projector-panel`, `projector-amber-unlit`) because a daylit projector lifts black to grey and these tones vanish first. Nothing bright changes.

**The Dark-on-Light QR Rule.** The join QR code is the one light field on the board: board-black modules on warm white. Phone cameras misread an inverted code.

## Typography

**Display Font:** Barlow Semi Condensed (with Barlow, system-ui)
**Body Font:** Barlow (with system-ui, -apple-system, Segoe UI)
**LED Font:** Quizzr Dots (with ui-monospace), weight 900, `ROND` 100. This is Doto with one glyph redrawn: zero takes the O's round outline in place of Doto's diamond, so a 0 on a clock reads as a figure, not a shape. Built by `scripts/fonts/patch-doto.py` into `src/ui/fonts/`, OFL licence alongside. Join codes are unaffected: their alphabet excludes both O and 0.

**Character:** Barlow is the signage grotesk: plain, warm, legible at arm's length and across a hall. Doto is the board's own dot-matrix characters: round, heavy dots that read as lit rather than as an outline. All three faces are self-hosted, so neither campus Wi-Fi nor a locked-down projector network waits on a font CDN.

### Hierarchy
The ramp as shipped, by role. Every size in the build is listed here. Sizes named with Tailwind steps are given in px (xs 12, sm 14, base 16, lg 18, xl 20, 2xl 24, 3xl 30, 4xl 36, 5xl 48, 6xl 60, 7xl 72).

**Dot matrix (Doto 900, `ROND` 100, line-height 1; floor 20px, `led` token):**
- **Codes and counts in rows** (20px): course codes on the admin board, ranks and counts in phone and live-control lists.
- **Inline codes and cells** (22px, `led-cell`): the course code on a page title or phone header, the 36px letter cell.
- **Live-control join code** (24px); **admin wordmark** (26px); **live-control small clock** (32px).
- **Code cells** (34px, `led-code`): phone join-code cells and the phone podium ranks. **Large letter cell** (40px).
- **Clocks, counts and places on staff and phone screens** (48px, 56px `led-clock`, 64px, 96px, 112px): the live-control clock and answered count (48px), the joined count and phone countdown (56px), your place (64px), the results-in clock (96px), the next-question clock and final place (112px). **Auth wordmark** (52px).
- **Projector** (`led-hall`): leaderboard rank (48px), answered count (60px), option tallies (3.5rem), joined count and podium rank (7rem), the question clock (8.5rem), hall join-code cells (150px), the transition countdown (18rem).

**Projector condensed sans (Barlow Semi Condensed, set inside `.projector`):**
- **Question** (600, `projector-question`): stepped by length at 6.5rem (up to 90 characters), 5.25rem (up to 170), 4.25rem (up to 300), 3.25rem beyond (`projector-question-min`). The warning line in the question slot uses the 4.5rem `projector-q` scale.
- **Stats question** (500, 2.5rem, `projector-stats-question`), in muted ink above the distribution.
- **Options** (500, 2.125rem, `projector-option`): the options floor.
- **Status words** (600, 8rem, `projector-status`): "Paused".
- **Heads and captions**: section name (72px), state heads such as "Session closed" (60px), quiz title, state captions and "joined" (36 to 48px), verdict words, leaderboard names and podium names (36px), board labels raised to 30px, captions and footers (24 to 30px, Barlow or the condensed cut).

**Staff and phone sans (Barlow for prose, Barlow Semi Condensed for heads and labels):**
- **Page title** (condensed 600, 28px, `headline`).
- **Phone verdict** (condensed 700 caps, 32px, `verdict`); the no-answer verdict and the phone's large status line (22px and 34px, condensed).
- **Section and state heads** (condensed 600, 20 to 24px, `section-head`): panel and sign-in heads (20px), phone waiting and finished heads (24px), the live-control current question (21px, condensed 500).
- **Row titles and thumb button** (condensed 600, 18px): course and quiz names on boards, the 56px Submit and Join.
- **Card titles** (condensed 600, 17px, `title`) and **options and questions on the phone** (Barlow 400, 17px, `option`).
- **Empty-state titles** (condensed 600, 16px).
- **Body** (Barlow 400, 15px, `body`): prose, capped at 68ch; also the md button label.
- **Secondary text** (14px, `secondary`): notice bodies, table cells, tabs, row metadata.
- **Captions** (13px, `caption`): hints, the sm button label, field labels (13px condensed caps at 0.08em, `field-label`), and the quizzes-panel standings cell from `sm` up.
- **Labels and badges** (condensed 600 caps, 12px): board labels at 0.12em in faint ink (`label`), badges at 0.08em (`badge`), field hints and error lines, the dev sign-in panel. 12px is the text floor.

**Icon exception.** Icons are sized in em to their text. One icon is set smaller than any text step: the 10px check inside the 16px manual-pick checkbox. It is an icon size, not a text step, and no text is set at 10px.

### Named Rules
**The Dots Are For Numbers Rule.** Doto sets codes, numbers, clocks and the wordmark only, never below 20px and never a word, a sentence or LaTeX. Below 20px the matrix stops reading as characters, so the small letter cell switches to Barlow Semi Condensed bold (14px).

**The 44px Question Rule.** The projector question is never below 44px at 1920x1080; its smallest shipped step is 3.25rem (52px). Projector options are never below 32px; the shipped floor is 2.125rem (34px).

**The State Is A Word Rule.** States (Live, Closed, Submitted, Correct, Excluded) are words in Barlow Semi Condensed caps, not dot-matrix.

**The Tabular Board Rule.** Tabular numerals are on for the whole body, not opt-in, so 5/5 sits above 12/20 and a ticking clock never jitters.

## Layout

A board of rows and columns. Admin screens sit in a 72rem container with 24px side gutters under a 56px header bar ruled off at the bottom. There is no sidebar: a course's panels are a tab strip that scrolls horizontally on a phone and brings the active tab into view. Staff lists are ruled boards with fixed column templates (for example code / course / role / sections / students / waiting). The column heads appear from `md` or `lg` upward; below that each row collapses to a two-column grid, and counts gain their unit words inline.

Rows breathe at 16px vertically and 20px horizontally; column heads at 10px by 20px. The student phone is one column with 20px gutters: a 56px header row (LED course code, quiz title), then the stop line and clock, then the options panel, then a full-width submit bar pinned in the thumb zone that clears the safe area. The projector is full-screen with a 64px by 48px inset: status line and stops across the top, the clock at top right, the question owning the middle, and the answered count and fill ruled along the bottom.

## Elevation & Depth

Flat. A board has no shadows. Depth is tonal and ruled: the board (`board`) is the ground, a panel (`panel`) is one step up with a 1px rule border, hover lifts a row to `panel-raised`, and a chosen row takes the amber wash. The only "light" is emitted: lit LEDs against unlit ones.

### Named Rules
**The Flat Board Rule.** No box-shadow on panels, rows, buttons or cells. Structure is rules and tone steps.

## Shapes

Nearly square. Panels, buttons, inputs and notices use a 4px corner (`rounded.card`); letter cells, code cells and badges use 3px (`rounded.cell`). The hall-size join code cells are the one larger corner (6px). The only round forms are LEDs themselves: stops, the lamp and the spinner. Borders are 1px for rules and controls and 2px for cells, stops and verdicts; the projector's stops go to 3px because a washed-out projection loses a 2px outline first.

## Components

### Buttons
Signage for an action: short, upper case, unmistakable.
- **Shape:** gently squared (4px).
- **Primary:** Amber LED fill, Amber Ink text, Barlow Semi Condensed 600 caps at 0.06em. Sizes 32px, 40px, and 56px (the thumb-zone Submit and Join, full width on the phone).
- **Hover / Focus:** hover moves to Amber Hover with a 150ms colour crossfade. Focus is the global 2px amber ring offset 2px against the board, never removed. Disabled drops to 40% opacity and stays in place, so Submit is present but unlit until an option is chosen.
- **Secondary:** transparent with a Strong Rule border and warm white text; hover raises the fill and lightens the border to faint ink.
- **Ghost:** muted text, no border; hover raises the fill.
- **Danger:** red LED text and a 60% red border; hover takes the red wash.
- **Busy:** a small ring spinner joins the label and the button disables.

### Chips
- **Badge:** 3px corner, 1px border at 40% of its tone over the tone's wash, 12px condensed caps at 0.08em. Tones: neutral, good, warn, bad, accent. Tab counts use an accent badge.

### Cards / Containers
- **Corner Style:** 4px.
- **Background:** Panel over the board.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** 1px Rule. Headers are ruled off below at 16px by 20px, with a 17px condensed title and optional muted description.
- **Internal Padding:** 20px; empty states 48px vertical, centred.

### Inputs / Fields
- **Style:** Board fill inside a panel, 1px Strong Rule border, 4px corner, 15px warm white text, faint placeholder. Selects carry a drawn chevron in muted ink.
- **Focus:** the border and a 1px ring go amber.
- **Error / Disabled:** errors sit below in red with the cross icon and the message; disabled is 60% opacity with a not-allowed cursor.

### Navigation
- **Header:** 56px bar, the LED wordmark at 26px on the left, the signed-in name and a ghost Sign out on the right, one rule below.
- **Tabs:** 14px condensed caps at 0.08em in muted ink. The active tab turns amber with a 2px amber underline that sits on the strip's rule.

### Notices and Toasts
Inline messages carry an icon per tone (info, check, alert, cross). Only the title takes the tone colour; the body stays in warm white at 85% so a paragraph never shouts. Toasts stack top right on desktop and top centre on a phone.

### Option Board (signature)
The options on the phone are one ruled panel, never floating tiles. Each row is at least 64px tall with a fixed Letter Cell on the left and the option (Markdown and LaTeX) at 17px. Choosing lights the cell and gives the row the amber wash; nothing else moves. After submit or lock, unchosen rows go muted at 50%.

### Letter Cell (signature)
A fixed 2px-bordered square holding the option letter; the same mark means the same thing on every screen.
- **Idle:** hollow, unlit-amber border, amber letter.
- **Chosen:** lit amber, amber-ink letter.
- **Correct:** green fill, board-black letter.
- **Wrong:** red fill, board-black letter (this student's wrong answer only).
- **Muted:** rule border, faint letter.
Sizes: 24px (letter in Barlow Semi Condensed bold, 14px), 36px (22px LED), 64px (40px LED). The row's words ("Correct", "Your answer") carry the meaning too, so nothing depends on telling amber from green.

### Stops (signature)
The quiz as a line of LED dots on a rail: delivered stops filled unlit amber, the current stop lit amber, upcoming stops hollow. The rail behind reached stops is unlit amber, ahead of them a rule. Captioned by a label such as "Question 1 of 5". Large size on the projector (20px dots, 3px border, 4px rail).

### Roll (signature)
A changed value rolls over in place, character by character: each changed character drops into its cell from above (220ms, `cubic-bezier(0.16, 1, 0.3, 1)`) while unchanged characters hold still. The first render never animates, and reduced motion collapses it to an instant swap. Used for clocks, state words and ranks.

### Code Cells and Lamp
Join codes show each character in its own fixed cell, the way a board shows a train number: 44px by 56px (34px LED) on the phone, 144px by 208px (150px LED) on the projector. Empty cells take a Rule border, filled ones Strong Rule, the entry cell an amber border with an amber caret bar. The Lamp is an 8px LED beside a state word: solid amber when live, hollow unlit amber when not, so the difference survives greyscale.

### Verdict
A 2px-bordered block over the tone's wash: check icon and "Correct" in green, cross and "Incorrect" in red, both 32px condensed caps; "No answer recorded" in muted ink at 22px with a line of explanation.

### Icons
Drawn SVG strokes at 2.25 weight, sized to 1em of the surrounding text, round caps and joins. Never Unicode glyphs, whose shapes differ on every phone.

## Do's and Don'ts

### Do:
- **Do** reserve Amber LED for the one live or actionable thing: the clock, the code, the lit stop, the chosen cell, the primary action.
- **Do** set codes, numbers, clocks and the wordmark in Doto at 20px or larger, and everything else in Barlow or Barlow Semi Condensed.
- **Do** write every state as a word in Barlow Semi Condensed caps, and pair every status with an icon and that word.
- **Do** put options in one ruled panel with a fixed Letter Cell per row, using the five cell states exactly: idle hollow, chosen lit, correct green, wrong red, muted.
- **Do** lay staff lists out as ruled boards with fixed columns and label column heads.
- **Do** wrap projector surfaces in `.projector` so the quiet tones rise, and size the projector question by its length, never below 44px.
- **Do** keep the join QR dark on light (board modules on warm white).
- **Do** let a changing value roll over in its cell, and keep state changes to 150ms colour crossfades.

### Don't:
- **Don't** set words, sentences or LaTeX in Doto, or use Doto below 20px. The small letter cell uses the condensed sans.
- **Don't** add motion other than the roll: no `animate-pulse`, bounce, slide-ins or entrance animations.
- **Don't** convey status by colour alone.
- **Don't** lay options out as separate rounded tiles, or staff lists as card grids.
- **Don't** put shadows on panels, rows, buttons or cells.
- **Don't** use Unicode glyphs (check marks, crosses) as icons; use the drawn icon set.
- **Don't** invert the QR code onto the dark board.
- **Don't** introduce a second accent hue, or bring back the grey-card and indigo-button admin template.
