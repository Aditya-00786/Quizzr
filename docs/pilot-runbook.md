# Pilot runbook

Phase 5's second half is a pilot with one class of roughly 60, exit criterion
"zero P0 incidents". This is what to do before, during and after — and what to
watch, since the failures that matter in a lecture theatre are not the ones a
test suite finds.

## Before the lecture

**A week ahead**

- [ ] Bookmark `/admin` — that is the staff entry point. `/` is the student page;
      it links to the staff sign-in only by a small line under the button.
- [ ] Google sign-in is set up end to end ([google-sign-in.md](google-sign-in.md)),
      and you have signed in once on the hosted site with a campus account.
- [ ] Upload the real roster. Watch the diff preview: any `✗ unparseable` row is a
      student who cannot join, and the fix is an `email` column for those rows.
      Dual degree, first degree and higher degree all derive; PhD does not.
- [ ] Confirm every student appears in exactly one section, and that the section
      matches the room they will actually be sitting in. A wrong section is the
      single most likely cause of a student being unable to join, and it presents
      as `ERR_WRONG_SECTION` rather than anything alarming.
- [ ] Author and **publish** the bank. A quiz can only bind a published version.
      The quickest way is a spreadsheet: in the bank, **Import / download** →
      download the blank Excel template, fill one question per row (each with
      its own time in seconds, and optionally an explanation), and import it.
      Nothing imports until every row is right, and the preview says what to fix.
- [ ] Make the pool bigger than the quiz. Each section is dealt its own questions
      from the bound version, avoiding what the other sections got, so
      **pool >= questions-per-quiz x number-of-sections** gives every section a
      completely different paper. Four sections of five needs twenty. Below that
      the quiz still runs; some questions just repeat between rooms.
- [ ] Set the quiz's questions-per-section and gap between questions when you
      create it. Each question's time comes from the bank, and the draw deals
      every section a paper of about the same total time (never at the cost of a
      fresh question); the quiz list shows each section's length. A pool with a
      wide spread of times balances best. Settings stay editable until a section **starts** — after that
      they are locked, because changing them would put sections on different
      papers.
- [ ] Tell the class: tap an answer, then press Submit. If time runs out before
      Submit, whatever they have chosen is submitted for them; changing a choice
      is possible only until Submit.
- [ ] Decide the focus rules in the quiz's settings (on by default): a student
      who leaves the quiz page — another app, tab or window, or out of full
      screen — for more than 10 seconds, or more than 3 times, is suspended until
      you reinstate them. Add a **note to students** if there is anything to say
      beyond the standard instructions (calculators, notes). Tell the class in
      advance: when they join they tap **I'm ready**, which puts the phone in full
      screen, and they stay there until the quiz ends. iPhones cannot go full
      screen; there it means staying on the page.
- [ ] Decide `drop_lowest_n` before the first quiz, not after. Changing it later
      reorders standings in public, which is audit-logged for good reason.

**The day before**

- [ ] Run the readiness check below.
- [ ] Open the quiz and create the session for the section. Note the join code.
- [ ] Load `/project/<sessionId>` on the actual projector machine, signed in as
      the person who will run the quiz. Check the join code is legible from the
      back row — that is the one thing no amount of CSS review substitutes for.
- [ ] Have one student join from a real phone on campus Wi-Fi and confirm they
      appear in the lobby. They sign in first, then enter the code — so tell the
      class to expect the Google prompt before the code field.

**Readiness check** — run in the SQL editor:

```sql
-- Watchdog: must report canCloseWithoutClient AND willPassGatewayAuth true.
select jsonb_pretty(public.configure_watchdog(
  'https://<project-ref>.supabase.co/functions/v1/advance_session'));

-- Realtime must be limited to these two tables. Anything else leaks.
select * from public.assert_realtime_scope() order by ok, table_name;

-- Recent watchdog calls: a 401 here means it is being refused at the gateway.
select * from public.watchdog_recent_calls(5);
```

And from a terminal:

```bash
supabase functions list      # six functions, all ACTIVE
```

## During the lecture

**Read each question aloud as it appears.** The question is on the projector and
only there — phones show the options alone, so that a shared join code is not
enough to sit the quiz from a hostel room. That makes the room the single source
of the question, which is exactly the wrong situation for a student at the back
or with a visual impairment. Reading it out costs ten seconds and removes the
problem.

**Run the quiz from your own laptop, never from the projector machine.** The
projector is a display; touching it mid-class is how a session gets ended by
accident.

**Lock entry once the room has settled.** The button is in the control panel
header. It turns away students who have not joined yet; anyone already in can
still reconnect when their phone drops, so locking cannot strand a student who is
sitting in front of you. Unlock is the same button.

Keep two things visible on your laptop:

- the control panel — `answered n / N` tells you whether to force close early
- the access-request badge — a stuck student is resolved in about ten seconds,
  and they can be admitted mid-quiz

**If a student cannot join**, the error code tells you which of four things it is:

| What they see | What it means | What to do |
|---|---|---|
| `ERR_DOMAIN` | not a campus account | they are signed into a personal Google account; sign out and back in |
| `ERR_NOT_ENROLLED` | campus account, not on this roster | they press "Request instructor access"; you approve it from the panel |
| `ERR_WRONG_SECTION` | right person, wrong room's code | give them their own section's code — the screen names their section |
| `ERR_SESSION_CLOSED` | the session has ended | nothing to do |

**If a student is suspended**, live control lists them under **Suspended** with
the reason ("Away more than 10 s", "Left more than 3 times"). A suspended phone
says so and tells the student to ask you. A suspended student's quiz does not count:
no rank, no marks, and the standings treat it as missed. **Reinstate** puts them
straight back in, with their count of leaves reset, and the quiz counts for them
again with every answer they gave before the suspension; the questions they could
not answer while suspended stay unanswered. Reinstating works after the quiz has
ended too (the session is ranked again) — recompute the standings afterwards, as
after a void. A dead battery, a phone call or a dropped Wi-Fi looks
the same as leaving on purpose, so a short word with the student before
reinstating is usually all it takes.

**If your browser tab dies mid-question**, the question still closes: the
watchdog does it within about five seconds of the deadline. Reopen the control
panel and carry on. This is worth knowing because the instinct is to panic and
start a new session, which would lose the answers already submitted.

**To stop a session that has not started**, delete it. The lobby has a Delete
session control, which removes it, shows what it would change first, and frees
the section so you can open it again later.

**Do not** end the session to fix a bad question. Void it — that removes it for
everyone in every section, recomputes immediately, and leaves an auditable
reason. Ending the session early instead marks students out of the questions
they were actually asked, which is correct, but you cannot resume.

## After

- [ ] End the session deliberately. `ENDED` triggers the standings recompute.
- [ ] Check the session results grid. Look for a column of `·` (unanswered)
      across many students on one question — that usually means the question was
      unclear or the time limit was too short, not that the class failed it.
- [ ] Check the section comparison if more than one section has sat it. A later
      section markedly above an earlier one is the leak signal; it is not proof,
      and a genuinely stronger section looks identical.
- [ ] Export the session CSV while it is fresh.

## What counts as a P0

The exit criterion is "zero P0 incidents", so it is worth being precise about
what that means rather than deciding in the moment:

- a student who could not answer a question they were present for, for any
  reason attributable to the platform
- an answer submitted and acknowledged that is not reflected in the results
- a mark that cannot be explained from the student's own answers
- the answer key visible to any student before a question closed
- a session that could not be advanced or ended

Anything else — a slow phone, a student who mis-typed a code, a question with a
typo — is a defect to log, not a P0.

## Known limits, stated in advance

These are deliberate, and it is better to be able to say so than to discover
them mid-lecture:

- **A student's own device failure has no remedy** (§6.7). If a phone dies at
  question 7, those questions are lost to them and `drop_lowest_n` absorbs it at
  quiz granularity. The policy is that the rules are identical for everyone and
  device risk is the student's. Say this before the first quiz, not after.
- **There is no excused absence.** A student with documented medical leave has
  only `drop_lowest_n`. §18 flags this for revisiting after a semester.
- **Cross-section leakage is accepted, with detection.** All sections take the
  same questions; the comparison view is the mitigation, not prevention.
- **The focus rules deter; they do not prove.** They see the quiz page leave
  the screen, lose focus or leave full screen. A second phone, a neighbour, or
  notes on the desk are beyond any web page. Treat a suspension as a prompt to
  talk to the student, not as a finding.
- **The live standing is provisional.** Voids and settings changes move it. The
  published snapshot is what counts, and students are told so on the board.

## Load and performance, as measured

| Target (§13) | Measured | Where |
|---|---|---|
| 400 concurrent students | 4800 submissions, 0 lost | `scripts/load-test.mjs`, local |
| Answer ack p95 ≤ 500 ms | 122 ms (p99 613 ms) | same |
| Distribution matches stored rows | exact, all 12 questions | same |
| `recompute_standings` ≤ 5 s | 223–545 ms at 12×4×300 | `scripts/standings-scale.mjs` |
| Phone bundle ≤ 250 KB gzipped | 221 KB JS+CSS; +47–88 KB fonts on the first maths question | measured in-browser |

Two caveats worth carrying into the pilot:

**The latency figures come from one machine, not sixty phones.** They measure
whether the database holds under the arrival rate, which it does with a wide
margin. They do not measure campus Wi-Fi with sixty contending clients. The
pilot is the first real measurement of that, and it is the number to write down.

**The bundle is 221 KB of JS and CSS, plus 47 KB of KaTeX fonts, so 268 KB
total on first load.** That passes §13's 250 KB on the JS-and-CSS reading and
exceeds it slightly once fonts count. The 250 KB figure is a proxy for the
target that actually matters — time to interactive under 3 s on an old Android —
so 18 KB either way is not the thing to optimise.

What was worth fixing is WHEN those bytes arrive. The fonts are now warmed on the
join screen (measured: they start loading at 81 ms), so the first question
renders from cache instead of fetching 47 KB with a countdown already running.
Same total, moved into idle time.

If the pilot shows time to interactive is genuinely a problem, the remaining
levers are subsetting the KaTeX fonts, or loading KaTeX only for questions that
contain maths. Note also that 730 KB of DECODED JavaScript has to be parsed,
which on a slow CPU may cost more than the download — in which case the answer is
less JavaScript rather than smaller JavaScript. Measure before choosing.
