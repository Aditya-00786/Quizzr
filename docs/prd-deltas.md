# Deviations from PRD v5.1

<a id="source"></a>Source document: `live-quiz-prd-v5-1.md`. Everything below is a
place where the implementation differs from the PRD's literal text, with the
reason. Nothing here changes a product decision — these are all cases where the
PRD specified a mechanism that the platform cannot express as written, or where
two sections disagreed.

## Schema

**1. `roster.course_id` is denormalised.** §11 asks for "one roster row per
(course, email)" and "email NOT IN course_members of the same course", neither of
which is expressible against `section_id` alone. `sections` carries
`UNIQUE(id, course_id)` and `roster` a composite foreign key
`(section_id, course_id)`, so the denormalised column cannot drift from the
section's course. This buys a real `UNIQUE(course_id, email)` constraint instead
of a trigger that would race under concurrent upsert.

**2. `roster_section_history` is a new table.** §11 lists only
`moved_from_section_id`, but §3.4.3 and test 42 require quiz slots to be
evaluated against the section a student held *on each quiz's date*. One prior
section id cannot answer that for a semester with two moves. A student who moves
keeps one roster row — `section_id` is updated — which is what keeps
`answers.student_id` stable across the move.

**3. `roster.removed_at` added.** §9.1 says removing a student must not delete
their historical answers, so removal is a soft flag.

**4. `sessions.paused_ms_current_question` added.** §6.1 subtracts `paused_ms`
from the elapsed time of *that* question; the session-lifetime
`paused_ms_total` in §11 would over-credit every question after the first pause.
Both are kept.

**5. `sessions.paused_from_state` added.** §4.1 requires resume to return to the
prior state; nothing in §11 stored it.

**6. `speed_weight` lives only on `question_banks`.** §6.1 makes it per bank. It
is deliberately absent from `course_settings` — two places to configure one
scoring input is how the live path and a recompute come to disagree.

**7. `bank_access_log` added.** Backs §3.2's "the bank detail view lists every
member who has had access, with dates".

## Constraints the PRD states as CHECKs but Postgres cannot express that way

**8. "Exactly one `is_correct` per question" (§5.4, §11).** A row-level CHECK
cannot count siblings. Implemented as a partial unique index
`(question_id) WHERE is_correct` for at-most-one, plus a DEFERRED constraint
trigger for exactly-one so an author can move the correct flag from option A to
option B inside a single transaction. Publish-time validation checks it a third
time (test 30).

**9. "email NOT IN course_members of the same course" (§3.2, §11).** A pair of
constraint triggers, enforced from both directions. Because approval writes
`roster.email` through the same INSERT/UPDATE path, the approval case (test 16)
is covered by the same trigger rather than a separate check.

## Enforcement mechanics

**10. "students: NO grants (revoke all)" on `questions` / `question_options`
(§3.7).** Students and staff share the `authenticated` Postgres role, so this
cannot be a GRANT — a revoke would lock staff out too. Implemented as policies
whose `USING` clause requires `has_capability(...)`, so a student JWT gets zero
rows from both tables. §3.7's own acceptance criterion accepts "denied or empty",
and empty is what this produces.

**10b. Table privileges are stated explicitly, and new tables are private by
default.** §3.7 describes the posture but the migrations originally inherited it
from the project's ambient default ACL, which differs by project age: older
Supabase projects grant `arwdDxtm` on new tables to `anon`, `authenticated` and
`service_role`, newer ones grant only `Dxtm`. That made every server-side path
work on an older project and fail on a newer one. Migration 0011 now grants
`service_role` explicitly (it is the trusted server-side identity and already
carries `BYPASSRLS`) and sets `ALTER DEFAULT PRIVILEGES … REVOKE ALL … FROM anon,
authenticated`, so a future table is unreadable until a migration deliberately
grants it. A table readable by `authenticated` until somebody remembers to revoke
it is how an answer key ships to the client.

**11. Students need a real SELECT policy on `sessions`, not just
`v_session_public`.** §3.7 routes students through the view, but Realtime
`postgres_changes` evaluates RLS against the *base table*, so a view-only grant
would leave phones with no live updates (§12). The policy is scoped to the
student's own section, and nothing confidential may ever be added to that row —
`reveal_payload` is written only after a question closes.

**12. The all-answered close is a flag, not a transition (§4.3).** An
`AFTER INSERT` trigger cannot perform the transition without becoming a second
implementation of the state machine. It sets
`session_questions.close_requested_at`; `advance_session` remains the only
transition authority.

**13. `pg_cron` at a 2-second cadence (§4.3) — confirmed working.** Sub-minute
schedules need pg_cron ≥ 1.5; Supabase ships 1.6.4, and `'2 seconds'` schedules
directly, so the PRD's cadence is met exactly rather than approximated. The
one-minute fallback remains in migration 0012 for an older server.

Both `pg_cron` and `pg_net` must be enabled, and migration 0012 does so from SQL.
Until they were, the watchdog was not scheduled at all and `cron.job` did not
exist — auto-close was proposed only by the runner's dashboard, with nothing
independently guaranteeing it. Verified end to end: a question left past its
deadline gets `close_requested_at` set within ~4s with no client involved.

**13b. The `pg_net` call in the watchdog was wrong in two ways.** It named
`extensions.http_post`, but pg_net installs into schema `net`; and it passed
headers as the third POSITIONAL argument, which is `params` — the query string.
Had the schema been right, the watchdog would have appended the shared secret to
the URL, where every proxy in the path logs it. The call now uses named
arguments.

**20. Twelve foreign keys needed explicit `ON DELETE` actions (§10).** They were
left at the default `NO ACTION`, which is checked immediately unless the
constraint is declared `DEFERRABLE`. A course delete reaches `sections` and
`quizzes` in an unspecified sibling order, so `delete from courses` aborted on
`sessions.section_id` whenever sections went first — meaning "course deletion
cascades" did not work. Migration 0013 sets `CASCADE` where the child cannot
exist without the parent and `SET NULL` for the three reference columns
(`sessions.current_question_id`, `roster.moved_from_section_id`,
`access_requests.bound_roster_id` — declined requests are retained for audit).
This is hard deletion only; the normal path remains the soft delete of §10 and
`roster.removed_at`.

## Client contract

**14. `shuffleSeed` removed from the `get_active_question` payload.** §5.1
returns a seed while §5.2 derives the order from `hash(student_id, question_id)`.
Shipping both would be two sources of truth for one ordering; the client derives
it.

**15. `get_own_session_standing()` added.** §4.1 shows the student their own rank
*and percentile*, which is uncomputable from an own-row-only table. This is the
smallest addition that makes the screen possible without widening RLS.

**16. `uuid_generate_v7()` exists in SQL as well as TypeScript.** §2.4 generates
keys in application code, but `submit_answer` inserts `answers` rows from SQL.
Both paths now produce time-sortable ids.

## Interpretation calls

**17. Ranks are competition-style; `display_name` orders ties for display
only.** §6.2 ends its tiebreak chain with `display_name`, which would make every
rank unique — but §8.4 asks for "all students tied at rank 10" and §6.5 for "all
students tied at the cutoff", which only mean something if genuine ties share a
rank. So rank is computed over the score keys, and the name settles presentation
order within a tie. This is the reading that keeps a contested bonus boundary
defensible.

**18. `is_correct` is still recorded on a voided question; only points go to
zero.** Correctness remains a true fact about the answer, and voids are
reversible (§6.6) — an un-void has to restore the original numbers by recompute.
Exclusion happens at aggregation time, where the void also leaves the
denominator (§6.3, test 32).

**19. A mid-semester admit's zeros.** §6.4 says they hold zeros for quizzes that
ran before admission. Since their section history does not cover those dates,
`sectionAt()` falls back to their earliest section, producing a synthetic zero
rather than no slot at all.

**21. The marks denominator counts questions DELIVERED, not questions loaded
(§6.3).** §6.3 defines `session_marks` over `non_voided_question_count` without
saying whether an undelivered question counts. Taken literally, a session ended
after question 2 of 3 marks everyone out of 3 — so the best possible score
becomes 2/3 for a question nobody was asked. Observed live during the Phase 2
run-through: four students each with 1 correct out of 2 delivered scored 1.67/5
instead of 2.5/5.

`advance_session` now builds the denominator from questions with
`started_at IS NOT NULL`, excluding voids as before. For a session that runs to
the end the two readings are identical; they differ only when a session is cut
short, which is exactly when the literal reading is indefensible. "You got 7 of
10 right" only means something if the 10 were put to the room.

**22. The live control panel is gated on `run_sessions`, not just on being
signed in.** The route guard only checks authentication, so anyone holding a
session URL previously got a control panel shell whose buttons were all refused
by the database. Correct, but it implies otherwise. The panel now reads
`my_capabilities()` and shows the no-capability state instead. Found by
accident: a student session in the same browser rendered the panel and every
action returned `ERR_FORBIDDEN`.

## Open, tracked

**`[OPEN-1]` — BITS ID category → email prefix.** Two categories are confirmed
and implemented:

| Category | Example ID | Derived email | Status |
|---|---|---|---|
| `H` — higher degree | `2023H1230987G` | `h20230987@…` | confirmed |
| `A` — first degree | `2023A7PS0987G` | `f20230987@…` | confirmed 2026-08-21 |
| `B` — dual degree | `2023B3A79876G` | `f20239876@…` | confirmed 2026-08-21 |

Dual degree carries two degree codes — the higher degree (`B3`) and the first
degree (`A7`) — and still resolves to the first-degree `f` prefix.

PhD is deliberately **not** implemented. Those rows reject with
`NO_PATTERN_MATCH` and come in via the mandatory-email CSV column or the
access-request path.

A wrong pattern here does not fail loudly — it derives a plausible email for the
wrong person, and the first symptom is a graded quiz attributed to somebody else.
So no pattern is added from an inferred shape.

## 23. Course creation needs a platform-level allowlist

§3.1's role model is entirely course-level — owner, co-instructor and TA, all
scoped to a course that already exists — and every capability derives from
`course_members`. It never says who may bring the first course into being, and
before any course exists there is nothing to derive from.

Phase 1 filled that gap with the domain check, which authorised all ~4000 campus
accounts: any student could sign in at `/admin` and create a course, becoming its
owner and so holding `manage_course` inside it.

Added `platform_staff`, an operator-managed email allowlist, checked by
`create_course()`. Rejected inferring staff from the email shape — student
addresses are regular (§3.4) so it would mostly work, and "mostly" is the
problem: a PhD student who TAs, a visiting instructor, or a format change moves
the boundary silently. Also rejected letting existing staff add more staff, which
turns one compromised instructor account into an escalation path.

Note that being a TA does not confer it either. Running sessions inside a course
and standing up new courses are different powers, and the tests assert that.

Managed with `grant_course_creation(email, note)` / `revoke_course_creation(email)`,
service-role only, both audit-logged. Revoking does not touch courses already
owned — that would orphan a running course.

## 24. The staff surface is gated as a surface, not only panel by panel

§3.1 defines capabilities per course, and the UI honoured that panel by panel:
each one read `my_capabilities()` and refused individually. Nothing checked
whether the account had ANY capability, so `/admin/courses/<id>/sections`
rendered the shell, header and tab bar for any signed-in account, with refusals
inside it. `/project/<id>` and `/admin/banks/<id>` had no capability check at
all, despite §3.1 listing "open projector" as a capability.

Added two gates. `RequireStaff` wraps the whole `/admin` subtree plus the
projector, and asks whether the account is staff anywhere. `RequireCourseCapability`
guards one course, session or bank, so a TA on one course cannot open another's.

Sign-in itself is not restricted, and cannot be: a role is not known until there
is a token to read it from. Authentication stays shared — one path, one domain
check — and authorisation happens the instant identity is known.

## 25. A student may read back their own answers

§3.7 gives students no readable path to `answers`, and §5.5 makes the reveal
verdict a local comparison against `reveal_payload.correctOptionIds`. Together
those meant the phone's memory of what it submitted lived in component state
only, so a reload told a student who had answered correctly that the question
counted as unanswered.

Added `my_session_answers(session_id)`, which returns the caller's own rows and
nothing else — resolved from their JWT, with no parameter naming a student, and
no grant on the `answers` table. `is_correct` and `points_awarded` are returned
only where `scored_at` is set, so it cannot report correctness while a question
is still open; `option_id` is returned unconditionally, since it is the option
the caller themselves chose.

Rejected persisting it in the browser: a second source of truth for something the
database already knows, still lost on a different device, and able to drift from
what was recorded.

Side effect worth noting: a reload during a question the student has already
answered now shows the waiting screen rather than re-offering the question, which
previously led to a submission the database refused.

## 26. The reveal payload carries the delivered options

§5.5 specifies the reveal payload as correctness plus a distribution. The
distribution is keyed by option id, and the phone holds the question text only
while the question is ACTIVE — so after a reload the bars had nothing to be
labelled with and fell back to bare letters, on a per-student shuffled order
where a letter is not a shared reference with anyone.

The payload now carries the options from the frozen snapshot: `optionId`,
`orderIndex`, `textMd`, and no correctness marker — that stays in
`correctOptionIds`, which is the single field §5.5 permits and only once the
question closes. Nothing is newly exposed: every phone in the room already had
this text while the question was open.

Taking it from the snapshot rather than the live bank also means an edit after
delivery cannot change what the reveal says was asked. The client no longer keeps
a copy of the last question at all, so the reveal cannot disagree with the
payload it is rendering.

## 27. The leaderboard prints correct-of-delivered, not points

§5.1's speed-decay points remain the ranking mechanism, and the ordering is
unchanged. What the student-facing boards print is not: a raw total like 4180 is
not a number anyone can check or compare against their own sense of how they did,
and it is not what the marks are computed from — §6.3 is accuracy-based.

The boards now show `correct / delivered`, which needed a denominator the client
cannot derive. It is not the number of questions in the quiz:

- only DELIVERED questions count (`started_at is not null`), the same rule §6.3
  uses for marks, so a quiz ended early marks students out of what they were
  actually asked;
- VOIDED questions count for nobody, so the denominator shrinks too — §6.6's own
  student-facing wording is "it scores nothing, and it does not count in the
  total either".

Added `session_delivered_count()`, surfaced through `get_leaderboard_top` and
`get_own_session_standing`. Both still return `total_points`, which the staff
analytics grid reads and the ranking is computed from.

Changed on the phone board, the phone's end-of-quiz card, and the projector
together — showing points in the room and fractions on the phones would have the
class comparing two different numbers for the same board.

## 28. The question is on the projector; the options are on the phone

The PRD sends the whole question to both screens, which makes a shared join code
sufficient to sit the quiz from anywhere. Split across the two surfaces, a remote
student receives four options and nothing to apply them to.

Enforced in `get_active_question`, which now returns `textMd` only to staff — not
in the client, where the text would still be in the response one devtools panel
away. Verified that students have no other path: `session_questions` is
`view_analytics`-only and `questions` is unreadable to them.

**This is a deterrent, not prevention.** A friend in the room can photograph the
projector. §6.4 takes the same position on cross-section leakage, and the
honest claim here is the same: the cheap path is gone, not every path.

Two consequences worth stating:

- The room is now the only source of the question, so **read it aloud**. A
  student at the back, or with a visual impairment, previously had it on their
  own phone and no longer does.
- The reveal carries the text (delta 26 already carried the options), so the
  stats screen shows the question. Withholding it after the close would serve no
  purpose and leave a distribution over an invisible question.

The projector's stats now name the options too. It only ever showed letters, and
since order is per-student (§5.2) "B won" means nothing in a room where no two
phones agree on what B was.

## 29. Display names are the full roster name

§8.4 specified "first name + last initial", reasoning that it is recognisable to
classmates and less exposing than a full name on a projector. The exposure
argument holds. The recognisability one does not survive real names here:

- `J K Sahoo` became `J S.` — the rule takes the first token and the last
  token's initial, so the initials that ARE the given name are discarded.
- `Aarav Sharma`, `Aarav Singh` and `Aarav Sahoo` all became `Aarav S.` In a
  cohort of sixty drawn from a common set of given names and surname initials,
  that collision is likely rather than unlucky.

A board where a student cannot tell which row is theirs fails at the only thing
it is for, so the full name is used, with the exposure accepted deliberately:
these boards are shown to the class the student is sitting in, which already
knows who is present. Whitespace is still normalised.

Existing rows are backfilled, but only where the stored display name still
equals what the old rule would have produced — anything else was set by other
means, and the migration reports how many it left alone rather than overwriting
them silently. `session_participants` carries a copy taken at join time and is
backfilled too, or every past board would keep its abbreviations.

Podium labels wrap at spaces rather than truncating. A step is a third of a phone
screen, and `Venkataraman ...` loses the surname — reintroducing exactly the
ambiguity this change removes.

## 30. Entry to a session can be locked

Not in the PRD. An instructor can close a session to new students — the room is
settled and nobody else should walk in on a shared code — while a student who had
already joined can still reconnect after a dropped connection.

That asymmetry needs no new bookkeeping: `session_participants` already records
who has joined, so "was already in" is derivable. Locked plus a participant row
is a rejoin; locked without one is a new arrival.

Deliberately not a session state. §4.1's machine describes where the quiz has got
to, and a lock is orthogonal — a session can be locked in the lobby, mid-question
or on the leaderboard, and locking must not disturb which question is open. It is
a timestamp column with its own RPC.

Capability is `run_sessions`, the same one that opens questions and the projector:
a TA running a session alone must be able to stop strangers joining it.

Two exemptions from the lock, both because the instructor has already decided:
an existing participant row, and an approved access request. The second matters
because approving a request *is* letting someone in, and having that silently
blocked by the instructor's own lock would be indefensible.

The lock is checked after enrolment and section, so a locked session still tells
a student in the wrong room that they are in the wrong room. `ERR_ENTRY_LOCKED`
offers no request path: the room was closed on purpose, so the remedy is the
instructor, not a queue.

## 31. The bank is a pool; each section is dealt its own paper

The PRD binds a quiz to a bank version and delivers every question in it to every
section. That makes a paper leaked out of the first room worth its full value in
the next, and §7.3 accepted the risk in exchange for being able to detect it.

A quiz now carries a `question_count`, and each section gets its own draw from
the pool, preferring questions no other section of that quiz has been given.
Sections therefore sit disjoint papers until the pool is exhausted, at which
point the draw tops up from the least-used questions rather than at random. The
draw is `core/questionDraw.ts`, run by the `create_session` Edge Function.

Zero overlap needs `pool >= questionCount * sections`. Below that, reuse is
arithmetic — the UI says how many sections get a fresh paper and how many more
questions would remove the overlap, at creation and in settings, because that
ratio is the whole value of the feature.

Session creation moved off the client. "Randomly chosen from the pool" is a
fairness claim that a browser making the choice cannot support, and the draw has
to read what other sections were given, which is not a student-visible query.

**Accepted cost: difficulty variance.** Sections sit different questions, so one
may draw an easier five. Every section sits the same NUMBER, so marks stay on one
scale (§6.3 divides by what was delivered), and §6.5's accuracy-only shadow
ranking plus `drop_lowest_n` absorb the variance across a semester. The
per-section comparison screen is re-framed accordingly (delta 32).

Instructors can hand-pick a section's questions instead, exactly
`question_count` of them, stored in `quiz_section_questions`. Mixing is allowed:
a hand-picked section is left alone by the draw, and the drawn sections treat
those picks as already used. The delivered order is shuffled either way.

Settings are editable until a section STARTS, not until a session is created —
sessions get made the day before, and locking then would punish preparing in
advance. Changing them re-deals every unstarted session, which has delivered
nothing.

## 32. Per-question timing is gone

*Superseded by delta 35: time is per question again, set in the bank.*

`questions.time_limit_ms` and `questions.base_points` were nullable overrides on
bank-level defaults, and being asked for them per question was the cumbersome
part of authoring. Timing is one number on the quiz, plus the gap between
questions, which was previously a compiled-in constant.

Base points is removed outright rather than moved. Since the boards report
correct-of-delivered (delta 27), points only order a leaderboard — the absolute
scale is unobservable, so a per-quiz knob would be a setting with no visible
effect. It is a constant in `create_session`, kept at the old 1000 so `cum_points`
comparisons across historical quizzes are undisturbed.

Destructive, and deliberately so: undelivered per-question overrides are lost.
Delivered questions are unaffected — `session_questions.snapshot` froze their
timing at delivery and scoring reads the snapshot.

## 33. The section comparison is a difficulty signal, not a leak detector

§7.3's leak detection was this comparison, and it rested on all sections sitting
the same questions. With per-section papers they usually share none, so there is
nothing left to detect a leak with — and much less to leak. The screen keeps the
per-section accuracy table and now says what it actually shows: whether the draw
dealt one section a harder paper. The threshold is renamed from a leak threshold
to a spread threshold, and the copy no longer claims a leak.

## 34. One LIVE session per section, not one row

Reported: delete a quiz's sessions and the panel still shows every section as
opened, with no way to start it. Two causes.

`listQuizzes` filtered deleted sessions on `deleted_at` — a column the query did
not select, so the check compared `undefined` and always passed. The filter had
been there from the start and had never once run. `settingsLocked` was derived
over the same unfiltered list, so a deleted-but-started session would have held
a quiz's settings locked forever.

Worse, `unique (quiz_id, section_id)` counted soft-deleted rows, so deleting a
section's session consumed that section's only slot permanently: re-opening it
failed on a duplicate key and the section could never sit the quiz again. It is
now a partial unique index over live rows.

Restoring a deleted session while another is live is refused, which is the right
way round — the invariant is one live session, not one row.

## 35. Time is per question again, and banks come from spreadsheets

Delta 32 moved timing onto the quiz because asking for it per question, in the
editor, was the cumbersome part of authoring. Most staff write their banks in
Excel, and there a time column is the easy part — and the time a question
needs depends on the question. So `questions.time_limit_ms` is back (5–300 s,
required), and `create_session` copies each question's own time into its
snapshot. The quiz's `time_limit_ms` is no longer read; it stays until every
deployed `create_session` reads the question's time, then a migration drops it.

A bank is imported from `.xlsx` (the default) or `.csv` — Question, Option A–F,
Correct (the letter), Time (seconds), Explanation — into the draft, after its
questions or replacing them, in one transaction (`import_questions`), all or
nothing. Existing questions took the time of the quiz that delivers them, so no
quiz changed length. Base points stay gone.

## 36. Sections are dealt papers of about one length

With per-question time, delta 31's draw could hand one section a paper twice as
long as another's. The draw now also matches each paper's total time to the
other sections' (per question, so a changed count does not chase old papers;
the pool's average question for the first section), within 5 s or 5%. It never
trades freshness for it: a swap is only ever fresh-for-fresh, or reused-for-
equally-reused, so the overlap guarantee of delta 31 is untouched.

## 37. An explanation per question

Optional `questions.explanation_md`. It gives the answer away, so it is shown
only once the answer is out: on the projector's answer screen, on the phones'
answer screen (it travels in `reveal_payload`, written only when the question
closes), and in the student's breakdown after publishing. `get_active_question`
never returns it.

## 38. Options carry no letter, shape or colour

§13 asked for options distinguishable without colour "by letter and shape", and
every option letter owned a shape and colour across phone, projector and staff
screens. But §5.2 shuffles options per student, so "the answer is C" — or "the
triangle" — named a different option on every phone and on the projector, which
lists them in authored order. Options are now identified by their text alone,
the one thing that reads the same everywhere; the phone marks the choice with a
plain tick box, and colour only ever marks the right answer. Letters remain
where staff author a bank, which no student sees.

## 39. A selection still on the phone at the close is submitted

§8.2 makes Submit a deliberate second step, and a student who chose and ran out
of time before pressing it scored as unanswered. The selection is now kept on
the server as it is made (`save_answer_draft`, held to every check
`submit_answer` makes), and when the question closes — deadline, instructor, or
everyone answered — `advance_session` turns each draft with no submitted answer
into the student's answer before scoring (`promote_answer_drafts`), timed at
when they made the choice and marked `answers.auto_submitted`. Submit is still
final and still wins. It is done server-side because the phone cannot be relied
on at the deadline: the live control closes at zero, and a locked phone runs no
code.

## 40. Leaving the quiz can suspend a student

The PRD has the phone carry only the options, so that being in the room
matters (§8.2), but nothing stopped a student reading the projector and
answering from a search on the same phone. Now, per quiz (on by default):
from Start until the quiz ends, a student is expected to stay on the quiz page,
in full screen wherever the device allows it. iPhones cannot put a web page in
full screen, so there it means staying on the page. Leaving means the page
hidden, the window losing focus, or full screen exited. A student away longer
than `focus_away_limit_ms` (10 s), or leaving more than `focus_max_leaves`
times (3), is suspended: nothing more is accepted from them (`submit_answer`
and `save_answer_draft` return `ERR_SUSPENDED`, and a selection still on their
phone is not submitted at the close).

The phone reports each leave and return (`report_focus`), and the server
applies the rules on its own clock wherever it heard the leave, so a phone that
stops reporting is still suspended on time (`apply_focus_rules`). Absences
under 2 s are not counted. Instructors see who is suspended and why on live
control ("Away more than 10 s", "Left more than 3 times") and reinstate with
one click (`reinstate_student`, audited as `session.reinstate`), which also
resets the student's count. It is a deterrent, not proof: a second device or a
neighbour is beyond any web page, which is why every suspension can be undone.

Before the quiz each phone shows a note: the standard instructions, then the
quiz's optional `student_note`. It says that leaving can get the quiz
suspended, but not the limits. "I'm ready" enters full screen and keeps the
screen awake (Screen Wake Lock); whether a student read it is not recorded.
Leave counts are working state and are cleared when the session ends; the
suspension itself is kept, since it explains the missing answers. With the quiz
open in two tabs, only the newer one reports (the older says so and can take
over), so a forgotten background tab cannot report a student as gone.

## 41. A suspended student's quiz does not count; a grace period at Start

Suspension now means the quiz is not considered for that student. They are
left out of the session's ranking (`rankSession`), so they hold no rank, marks
or score for it, appear on no leaderboard, and the standings treat the quiz as
missed: 0 correct, ranked below everyone who sat it, and absorbed by
`drop_lowest_n` like any absence. Their answers are kept and shown to staff
(the results grid and CSV mark them suspended, with the score columns empty
rather than zero), and the student is told in their history and breakdown.
Reinstating — during the quiz or after it — goes through the
`reinstate_student` Edge Function, which lifts the suspension and ranks the
session again, so the quiz counts with every answer they gave before the
suspension. As with a void, the course standings follow on the next recompute.
The live boards rank the rest of the room among themselves between rankings,
and "answered n of N" counts only students who can still answer.

The first `focus_start_grace_ms` (10 s, in `app_config`) after Start do not
count: an absence that begins inside it counts from its end, so a student who
was not yet in full screen when the quiz started, and gets there in time, has
not left at all. Their phone shows a calm ink clock and "Go full screen"
instead of the red countdown until the grace runs out.
