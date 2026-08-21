# Live Quizzing Platform — PRD v5.1 (Final)

**Status:** Ready for Phase 0 · Supersedes v5 · Target: BITS Pilani Goa campus
**Backend:** Supabase · **Scoring:** speed-decay leaderboard + accuracy-based marks

### What changed from v5
Roster identity resolution is reworked (§3.4, §3.5). Derivation now handles multiple ID categories, name matching is added as a **suggestion aid only**, and a student-initiated **access request** flow plus instructor manual authorisation gives a reliable escape hatch. `[OPEN-1]` is downgraded from a Phase 1 blocker to a refinement, since no student can now be permanently locked out by a derivation gap.

---

## 0. Decisions resolved

| Area | Decision |
|---|---|
| Grading | Instructor-driven. The platform ranks; the instructor awards. |
| Per-quiz marks | **Correct count only.** Toggleable per course. |
| Leaderboard | Speed-decay points. Competition layer, never the mark. |
| Cumulative standing | **Sum of correct answers** primary; points, then mean rank, as tiebreaks. |
| Absences | Count as zero, with instructor-configured **drop-lowest-N**. |
| Corrections | **Void a question for everyone and recompute.** No per-student adjustment, no excused status. |
| Question type | **Single correct answer only**, constraint-enforced. |
| Roles | Owner, co-instructor, TA. |
| Sections | **Supported.** Separate deliveries, **combined** course-wide standings. |
| Quiz banks across sections | **Same bank version for all sections.** Leak risk accepted, with detection. |
| Session leaderboard | **Top 10 by name**; everyone else sees only their own rank. |
| Fastest correct answerer | **Not shown.** Removed entirely. |
| Standings visibility | Instructor chooses **live** or **on publish**. |
| Ungraded quizzes | All quizzes count by default; instructor can exclude specific ones. |
| Roster identity | Derivation + mandatory-email fallback + **student access request** + **instructor manual authorisation**. Names suggest, never authorise. |
| Retention | Indefinite; instructor-controlled soft deletion. |

Still open: §18.

---

## 1. Product Overview

An instructor-paced live quizzing platform, modelled as a **server-authoritative state machine**. One staff member drives state; a projector view renders public state; N student phones render private state. All converge on a single row in `sessions`.

> **P1 — The client is a renderer, never a referee.** No client determines correctness, timing, scoring, or state transitions.
>
> **P2 — The platform ranks; the instructor grades.** No bonus mark is computed automatically. The output is a defensible, explainable ranking plus an export.
>
> **P3 — No student is ever permanently locked out by an automated rule.** Every identity failure has a human path to resolution, reachable from the phone, during class.

### The course hierarchy

```
course
 ├── sections            (a group of students with its own timetable)
 │     └── roster        (students belong to a section, not a course)
 ├── quizzes             (the GRADED unit — bound to one bank version)
 │     └── sessions      (one live delivery per section)
 └── standings           (course-wide, computed over quizzes)
```

**The quiz is the graded unit, not the session.** Every student has exactly one slot per quiz — filled by their own section's delivery, or empty if they missed it. This is what makes combined standings across sections coherent: denominators match automatically, and a Section A student is never marked absent for a Section B session they were never eligible to attend.

### Personas

| Persona | Device | Reads | Writes |
|---|---|---|---|
| Owner / Co-instructor | Laptop | Everything for their courses | Session state, banks, roster, settings, access approvals |
| TA | Laptop | Course data, analytics | Session state, banks, voids |
| Projector view | Shared display, under the runner's account | Public session state only | Nothing |
| Student | Phone | Own results, session top-10, sanitised state | One answer per question, one access request |

### v1 non-goals
Async/homework quizzes, free-text or numeric answers, team modes, proctoring, LMS grade sync, native apps, i18n, multi-correct questions, partial credit, per-student score adjustment.

---

## 2. Architecture

### 2.1 Stack

| Layer | Choice |
|---|---|
| Frontend | React 18 + Vite + TypeScript, Tailwind, static SPA |
| Backend | Supabase — Postgres, RLS, Auth, Realtime, Edge Functions |
| Auth | Google OAuth via Supabase Auth (`hd` hint) |
| Scheduling | `pg_cron` (watchdog) |
| Local dev | `supabase start`, migrations in-repo |

**Libraries:** `qrcode.react`, `papaparse`, `react-csv`, `katex` + `react-katex`, `zod`, `@tanstack/react-query`, `framer-motion`, `recharts`.

### 2.2 Where logic lives — the hot/cold split

| Path | Implementation | Why |
|---|---|---|
| **`submit_answer`** — hot | PL/pgSQL `SECURITY DEFINER` RPC | Up to 400 concurrent callers. Simple logic. `UNIQUE … ON CONFLICT` gives atomic first-write-wins in one round trip. An Edge Function here adds a hop to the most latency-sensitive operation for no benefit. |
| **`advance_session`** — cold | Edge Function (TS) over `core/` | Twice per question, one trusted caller, latency-tolerant. Holds transition legality, aggregates, correctness marking, scoring. |
| **`recompute_standings`** — cold | Edge Function (TS) over `core/` | After a void, delete, settings change, or session end. Shares the exact scoring code with the live path. |
| Reads | Postgres views + RPCs | RLS is the enforcement mechanism anyway |

**Rule: anything a student calls at scale is SQL; anything deciding correctness, marks, or state is TypeScript.** Exactly one scoring implementation exists; both the live path and every recompute go through it.

### 2.3 Layer rules

```
src/
  core/       Pure domain. State machine, per-question scoring, session ranking,
              quiz-slot assembly, drop-lowest, cumulative standing, shuffle,
              roster derivation, name similarity, validation. ZERO I/O,
              ZERO vendor imports.
  data/       The ONLY module importing @supabase/*. All queries and RPCs.
  functions/  Edge Functions. Thin handlers over core/.
  ui/         React. Imports core/ and data/ only.
  supabase/   migrations/, policies/, seed/ — version controlled.
```

**AC:** no file under `src/ui/` or `src/core/` imports `@supabase/*`. ESLint `no-restricted-imports`, CI-enforced.

### 2.4 Conventions worth keeping
UUIDv7 keys generated in application code · `timestamptz` in UTC, ISO-8601 on the wire · no Postgres enums, use `text` + `CHECK` · flat schema, explicit foreign keys · `zod`-validated JSONB · configuration via environment variables. Rationale in Appendix A. We are **not** building an adapter interface, repository abstraction, or conformance suite.

---

## 3. Roles, Identity, Access Control

### 3.1 Course membership
`courses.instructor_id` is replaced by `course_members`. `is_instructor()` becomes `has_capability(course_id, capability)`, and every RLS policy is written against it. This lands in Phase 0 — retrofitting a role model onto working policies is expensive.

Roles are **course-level**; a TA assigned to a course can run any section's session. Section-scoped staff is `[OPEN-2]`.

| Capability | Owner | Co-instructor | TA |
|---|---|---|---|
| Manage course members | ✓ | ✗ | ✗ |
| Course settings, sections, quiz schedule | ✓ | ✓ | ✗ |
| Manage roster | ✓ | ✓ | ✗ |
| **Approve / deny access requests** | ✓ | ✓ | ✗ |
| Create / edit question banks | ✓ | ✓ | ✓ |
| Publish a bank version | ✓ | ✓ | ✓ |
| Launch and run sessions, open projector | ✓ | ✓ | ✓ |
| Void / un-void a question | ✓ | ✓ | ✓ (notified, reversible — §6.6) |
| View analytics | ✓ | ✓ | ✓ |
| Publish standings | ✓ | ✓ | ✗ |
| Export CSV | ✓ | ✓ | ✗ |
| Delete sessions, quizzes, or courses | ✓ | ✗ | ✗ |

Approving an access request is roster mutation — it decides who is graded — so it sits with owners and co-instructors, alongside every other roster power.

TAs get bank publishing because authoring without it is hollow. Content quality is protected by publish-time validation (§9.2), not by withholding the button.

The CSV restriction limits **bulk export**, not knowledge — a TA reads the same figures in the analytics grid. It stops 300 students' marks and emails leaving the system as a file.

### 3.2 The TA integrity constraint (critical)
TAs at BITS are frequently students. A TA can read `question_options` and sees the answer key on the dashboard before reveal.

- **A person MUST NOT hold a `course_members` row and a roster row in any section of the same course.** Database constraint, enforced from either direction, and re-checked when an access request is approved.
- **AC:** adding a TA whose email is on any section's roster fails with `ERR_ROLE_CONFLICT`; the reverse fails; approving an access request from a `course_members` email fails.
- **Cross-semester exposure** is a course-design caution, not a software fix: a bank version reused next semester was seen by last semester's TAs. The bank detail view lists every member who has had access, with dates.

### 3.3 Layered enforcement
Every rule is enforced twice. The frontend layer exists only for error messaging.

| Rule | Frontend (UX only) | Database (authoritative) |
|---|---|---|
| Domain restriction | `email.endsWith('@goa.bits-pilani.ac.in')` else sign out, `ERR_DOMAIN` | RLS predicate on every student-facing policy |
| Roster membership | Query own roster row, else `ERR_NOT_ENROLLED` + request path (§3.5) | `join_session()` and `submit_answer()` verify the student's **section** matches the session's |
| Staff access | Route guard on `/admin` | `has_capability()` on every staff operation |

A student may only join a session belonging to **their own section**. Joining another section's delivery of the same quiz is rejected with `ERR_WRONG_SECTION`.

### 3.4 Roster identity resolution

`roster.email` is the join key, `NOT NULL`, and is the **only** thing that grants access. It is resolved once, at roster build time or at approval time, and never derived at query time.

#### 3.4.1 Derivation
BITS IDs encode a category, and the email prefix letter varies with it. The general shape:

```
ID:     {year}{category}{programme}{serial}{campus}    e.g. 2023H1230987G
Email:  {prefix}{year}{serial}@goa.bits-pilani.ac.in   e.g. h20230987@goa.bits-pilani.ac.in
```

- Implemented in `core/roster.ts` as a **strict allow-list of patterns**, each mapping a category code to a prefix letter and extracting year and serial.
- Higher-degree IDs (category `H`) map to prefix `h`. Undergraduate and remaining category → prefix mappings are `[OPEN-1]`.
- **Rows matching no pattern are rejected, never guessed.** A near-miss is a rejection.
- An optional `email` column in the CSV **always overrides** derivation.
- The upload shows a diff preview — `✓ derived` / `✎ overridden` / `✗ unparseable` — requiring explicit confirmation before insert.

**Fallback, available from day one:** make the `email` column mandatory in the CSV and treat derivation as a convenience that fills the field only on a confident pattern match. More roster preparation for instructors, zero derivation risk. This is what lets Phase 1 proceed while `[OPEN-1]` is confirmed.

#### 3.4.2 Name matching — suggestion only
Google supplies a display name at sign-in, which is useful for reconciliation. It **never grants access**.

The reasoning matters enough to record: Google display names are user-editable and not unique. If a name match admitted anyone, a student outside the roster could set their display name to match a rostered classmate and walk into a graded quiz. It is the one field in the system that the person being authenticated fully controls, so it cannot be an authorisation input.

Where it is used: when an unmatched account requests access, `core/nameMatch.ts` ranks unbound roster rows in that course by similarity (case-folded, punctuation-stripped, token-sorted comparison) and surfaces the top three to the instructor, each with a score. Serial-number similarity between the requester's email and a roster row's BITS ID is shown alongside. **A human confirms every binding.**

#### 3.4.3 Section moves
A student can be moved between sections. History is preserved, and their quiz slots are re-evaluated against the new section's deliveries from the move date forward. Audit-logged.

**AC:** a 300-row CSV with 5 malformed IDs inserts 295 and surfaces the 5 by row number. Zero silent drops.

### 3.5 Access requests and manual authorisation

The escape hatch that makes P3 true. Reachable from the phone, mid-lecture, in a few taps.

#### 3.5.1 Student side
A signed-in student whose **domain is valid** but who matches no roster row sees a clear message, a short error code, and a **"Request instructor access"** button. Nothing is queued until they press it — an access request is a deliberate act, not a side effect of a failed sign-in.

Pressing it opens a small form: their BITS ID (pre-filled if derivable from their email) and an optional one-line note. Submitting creates a request scoped to the course of the session they were trying to join, which the join code already identifies.

They then see request status on their own screen: pending, approved, or declined. On approval the client re-bootstraps automatically and drops them into the live session — no re-scan, no re-login.

Students whose **domain is invalid** get the domain error and no request button. The request path exists for campus accounts that failed a roster check, not for outsiders.

**Rate limits:** one open request per student per course, at most three requests per student per day across all courses. Prevents a queue full of noise while leaving a genuinely stuck student unblocked.

#### 3.5.2 Instructor side
A badge on the dashboard and the live control panel shows pending requests for the running session's course, so it's visible without leaving the quiz.

Each request shows the requester's email, Google display name, submitted BITS ID and note, timestamp, and the **top three suggested roster matches** with scores (§3.4.2). Actions:

- **Bind to a roster row** — one click. Writes the email into that roster row.
- **Add as a new roster entry** — for a student genuinely missing from the roster; requires choosing a section.
- **Decline** — with an optional reason shown to the student.
- **Decline and block** — suppresses further requests from that account for that course.

**Approval writes `roster.email`. There is no parallel allow-list.** One identity resolution mechanism means one place to audit, one place for RLS to read, and no divergence between "on the roster" and "allowed in."

**Guards, all enforced in the database:**
- The email must not already be bound to another roster row in that course.
- The email must not belong to a `course_members` row for that course (§3.2) — checked at approval, not only at member-add time.
- Owner and co-instructor only.
- Every approval, decline, and block is audit-logged with actor and timestamp.
- Approving mid-session admits the student to the quiz in progress; questions already closed are scored as unanswered, consistent with any other late join (§6.7).

### 3.6 The projector view
`/project/:sessionId` is a route in the admin app under the running staff member's session. No separate token, no second identity.

1. Read-only public state only. No controls, no roster, no answer key before `SHOWING_STATS`, no other sessions, **no access requests**.
2. **Kiosk mode** — no visible navigation; leaving the route by any means triggers re-authentication.
3. Idle auto-lock after 30 minutes in a terminal state.
4. Control actions are issued from the runner's own laptop; the projector machine is never touched during class.
5. "Open Projector" opens a new window with a reminder to end the session before leaving the room.

**Residual risk, accepted:** physical access to an unlocked projector machine confers that member's privileges — the same risk as an unlocked laptop, mitigated operationally.

**AC:** from `/project/:id`, no UI path and no direct URL reaches roster data, pending requests, another course, or the pre-reveal answer key without re-authentication.

### 3.7 RLS policy set (normative)

```
questions            students: NO grants (revoke all)
question_options     students: NO grants (revoke all)   -- holds is_correct
sessions             students: SELECT via v_session_public, own section only
answers              students: INSERT via submit_answer() only;
                               SELECT WHERE student_id = auth_student_id();
                               NO UPDATE POLICY AND NO DELETE POLICY EXIST
session_participants students: SELECT own row only
                               (top-10 via get_leaderboard_top() — §8.4)
course_standings     students: SELECT own row; board per visibility setting (§7.4)
access_requests      students: INSERT own + SELECT own only;
                               NO UPDATE (status is staff-only)
                     staff:    SELECT/UPDATE per has_capability('approve_access')
session_progress     staff only
courses/sections/    staff per has_capability();
  quizzes/banks      students: SELECT own roster row and own section only
roster               students: SELECT own row only
course_members       staff only
```

**Column hiding is structural, not policy-based.** Postgres RLS is *row*-level and cannot hide `is_correct` from a readable row. So `is_correct` lives on `question_options`, on which students hold no privilege at all, and question content reaches students only through `get_active_question()`, which does not select it. Every design placing `correct_id` on a student-readable row leaks the answer key to anyone with the network tab open.

Note that students cannot read `roster` rows other than their own, which means the suggested-match list is never exposed client-side — matching runs in the approval Edge Function.

**AC (CI, as a student JWT):** each returns denied or empty — `select * from questions`, `select * from question_options`, `select * from answers where student_id <> me`, `select * from session_participants where student_id <> me`, `select * from roster where email <> me`, `update answers set option_id = …`, `update access_requests set status = 'approved'`, and `join_session` for another section's delivery.

---

## 4. The Session State Machine

Implemented once in `core/stateMachine.ts` as a pure reducer, called by `advance_session`.

### 4.1 States

| State | Projector | Phone | Exit |
|---|---|---|---|
| `LOBBY` | Join QR + code, joined names, count | "Waiting for instructor" | Runner starts |
| `QUESTION_ACTIVE` | Question, countdown, answered count (no distribution) | Shuffled options, countdown, tap to lock | Deadline, all answered, or force-close |
| `SHOWING_STATS` | Distribution chart, correct option highlighted | Correct/Incorrect, points earned, distribution, running rank | Runner proceeds |
| `TRANSITION_COUNTDOWN` | Synced "Next in 5…" | Same countdown | `next_question_start_at` reached |
| `LEADERBOARD` | Session top 10 by name (§8.4) | Own rank + percentile + top 10 | Runner advances or ends |
| `PAUSED` | "Paused" | "Paused" | Resume → prior state, deadline recomputed |
| `ENDED` | Final top 10, frozen | Final card | Terminal |
| `ABANDONED` | — | — | Terminal (watchdog, 4h idle) |

The session leaderboard is **section-scoped** — it ranks the students in that room. The cumulative standing is course-wide (§7).

### 4.2 Legal transitions

```
LOBBY                → QUESTION_ACTIVE | ABANDONED
QUESTION_ACTIVE      → SHOWING_STATS | PAUSED | ABANDONED
SHOWING_STATS        → TRANSITION_COUNTDOWN | LEADERBOARD | PAUSED | ENDED
TRANSITION_COUNTDOWN → QUESTION_ACTIVE | PAUSED
PAUSED               → (resume to prior) | ENDED
LEADERBOARD          → QUESTION_ACTIVE | ENDED
ENDED | ABANDONED    → (terminal)
```

Anything else returns `ERR_ILLEGAL_TRANSITION`.

### 4.3 Transition authority
- Only `advance_session(session_id, expected_from_state, action)` mutates state, and only with the run capability.
- `expected_from_state` gives optimistic concurrency — a double-click or duplicate tab gets `ERR_STALE_STATE` rather than skipping a question.
- Idempotent on `(session_id, question_index, target_state)`.
- **Auto-close** is proposed by the runner's dashboard and independently guaranteed by a **`pg_cron` watchdog every 2s** closing any `QUESTION_ACTIVE` question past `deadline_at + 3s`. Students never propose transitions.
- **All-answered close:** an `AFTER INSERT` trigger compares `answered_count` to participant count and fires on equality. A student admitted mid-session raises the participant count, so the trigger reads it live rather than caching it.
- On `ENDED`, `recompute_standings` runs for the course.

### 4.4 Clock synchronisation
- Deadlines are absolute server timestamps on the session row.
- On join and every 60s the client calls `get_server_time()` and stores `offset = server_now − client_now` (median of 3 samples, discarding the slowest RTT).
- Countdowns render against `deadline_at − (client_now + offset)`.
- **AC:** a phone whose clock is 10 minutes fast shows a correct countdown.

---

## 5. Question Delivery and Answering

### 5.1 Serving
`get_active_question(session_id)` returns only in `QUESTION_ACTIVE`:

```jsonc
{
  "questionId": "…", "index": 3, "total": 12,
  "textMd": "Evaluate $\\int_0^1 x^2\\,dx$",
  "options": [{ "optionId": "…", "textMd": "$1/3$" }, …],  // isCorrect absent
  "basePoints": 1000, "timeLimitMs": 45000,
  "questionStartedAt": "2026-08-20T09:14:02.000Z",
  "deadlineAt":        "2026-08-20T09:14:47.000Z",
  "shuffleSeed": "…"
}
```

### 5.2 Shuffling
Deterministic Fisher–Yates seeded by `hash(student_id, question_id)` in `core/shuffle.ts` — stable across reloads. The client submits `option_id`; display position is never transmitted.

**AC:** two students get different orders; one student reloading three times gets an identical order all three times.

### 5.3 Submitting
`submit_answer(session_id, question_id, option_id)` — PL/pgSQL, `SECURITY DEFINER`:
1. Resolve caller → roster student, and assert their section matches the session's, else `ERR_NOT_ENROLLED` / `ERR_WRONG_SECTION`.
2. Assert `QUESTION_ACTIVE` and `question_id = current_question_id`, else `ERR_NOT_ACTIVE`.
3. Assert `now() <= deadline_at + 1500ms`, else `ERR_LATE`.
4. `INSERT … ON CONFLICT (session_id, question_id, student_id) DO NOTHING` — **first write wins**.
5. `server_received_at := now()`, set inside the function. Any client-supplied timestamp is ignored.
6. Return `{ accepted, reason }` — **never correctness**.

Steps 2–4 run in one statement-level transaction, which is why this path stays in SQL.

**AC:** 50 replays yield one row. A forged early timestamp changes nothing.

### 5.4 Single-correct constraint
Exactly one option per question carries `is_correct = true`, enforced by database constraint **and** at publish time. The schema shape (`is_correct` per option, `correctOptionIds` as an array in the reveal payload) already accommodates multi-correct if ever wanted, so nothing needs redesigning — but a bank cannot be published in a state the scorer doesn't understand.

### 5.5 Reveal payload
On entering `SHOWING_STATS`, `advance_session` writes `sessions.reveal_payload`:

```jsonc
{
  "questionId": "…", "correctOptionIds": ["…"],
  "distribution": { "<optionId>": 45, … },
  "answered": 178, "participants": 191,
  "voided": false
}
```

The only write that ever exposes correctness, and only after the question closes. Phones compare their locally stored `option_id` against `correctOptionIds` — no extra query, which is what makes peer-distribution display compatible with students being unable to read `answers`.

No individual student is ever named in this payload.

---

## 6. Scoring and Marks

Three distinct numbers from the same answer data. Keeping them separate is what makes the graded output defensible while preserving the competitive experience.

| Track | Basis | Used for |
|---|---|---|
| **Leaderboard points** | Speed-decay | Session projector, competition, tiebreaks |
| **Session marks** | Correct count | Per-quiz grade (toggleable) |
| **Cumulative standing** | Correct total, then points | Bonus marks (toggleable) |

### 6.1 Per-question scoring

```
elapsed_ms = clamp(server_received_at − question_started_at
                   − LATENCY_GRACE_MS − paused_ms, 0, time_limit_ms)

is_correct = option_id ∈ correct_option_ids

points_awarded = is_correct
               ? round(base_points × (1 − SPEED_WEIGHT × elapsed_ms / time_limit_ms))
               : 0
```

- `base_points` is **per question** (0–2000, default 1000), inheriting a bank default.
- `LATENCY_GRACE_MS = 300`; `SPEED_WEIGHT = 0.5`, configurable per bank. At the default, a correct answer at the buzzer still earns 50%.
- Time in `PAUSED` is subtracted, so pausing mid-question doesn't wreck that question's scoring.
- Voided questions contribute nothing to any track (§6.6).

### 6.2 Per-session results
For each participant, over **non-voided** questions:

```
correct_count = count(is_correct)
total_points  = Σ points_awarded
total_time_ms = Σ elapsed_ms over correct answers only
session_rank  = total_points ↓ → correct_count ↓ → total_time_ms ↑ → display_name ↑
```

Time accumulates only over correct answers: a wrong or skipped answer already costs a correct answer, and charging time on top would double-penalise and push students to guess instantly rather than think.

`session_rank` is computed **within the section's session**, since that's the room the leaderboard is shown in.

### 6.3 Session marks
When `per_quiz_marks_enabled`:

```
session_marks = per_quiz_max_marks IS NULL
              ? correct_count
              : round(correct_count / non_voided_question_count × per_quiz_max_marks, 2)
```

Marks ignore speed entirely. This is the number a student can contest, and "you got 7 of 10 right" ends the conversation.

### 6.4 Cumulative standing (course-wide, over quiz slots)

**Step 1 — build each student's quiz slots.**
- One slot per quiz in the course. A student's slot is filled by **their own section's delivery** of that quiz.
- Missed their section's session → synthetic zero (`correct_count = 0`, `total_points = 0`, `session_rank = last`).
- Excluded from every student's slot set: quizzes with `counts_toward_standings = false`, deleted quizzes, and quizzes where any section's delivery was `ABANDONED` or fully voided. **An abandoned session is not an absence** and consumes nobody's drop allowance.
- **Incomplete quizzes** — where at least one section has not yet delivered — are included in the instructor's live view but excluded from any standing shown to students (§7.4).
- A student admitted mid-semester via access request holds zeros for quizzes that ran before their admission, same as any absence.

**Step 2 — apply drop-lowest.**
- `drop_lowest_n` is a course setting, default 0, capped below the total quiz count with a warning.
- Order each student's slots by `(correct_count ↑, total_points ↑, quiz_date ↑)` and drop the first N. Deterministic, applied per student independently.
- Because zeros sort lowest, **`drop_lowest_n` is in practice an absence-tolerance dial** — it consumes missed quizzes before bad performances. The UI labels it accordingly.

**Step 3 — rank over retained slots only.**
```
cum_correct = Σ correct_count   over retained slots
cum_points  = Σ total_points    over retained slots
mean_rank   = avg(session_rank) over retained slots

standing = cum_correct ↓ → cum_points ↓ → mean_rank ↑ → display_name ↑
```

**Every level is computed over retained slots.** Summing points across all quizzes while dropping only from the correct count would let a dropped quiz keep influencing the ranking through the tiebreak — the single easiest bug to ship here, and the reason test 27 exists.

Two properties to state plainly in the UI, because both will otherwise generate questions:
- `cum_correct` is a coarse integer, so ties are frequent and near-constant at the top. **In practice the points tiebreak decides the bonus boundary most of the time.** Defensibility comes from the explanation being clean — "you both got 87 right, she was faster" — not from speed being excluded.
- Longer quizzes contribute more to the total. Under sum-of-correct this is benign: the metric is literally "how many questions you got right this semester."

**The platform does not compute bonus marks.** It publishes the standing, marks the configured cutoff, and exports. The instructor awards.

### 6.5 Cutoff support
Because bonus marks hang on a boundary, the analytics view must make that boundary legible:
- Configurable cutoff (top N), rendered as a line in the standings table.
- **Near-boundary flagging** — students within a small margin of the cutoff are highlighted, so an effectively-tied pair isn't invisible.
- **Accuracy-only shadow ranking** alongside. If the cutoff is identical under both, award with confidence; if it differs, you see exactly who is affected. One extra column, and the best available defence against a contested boundary.
- All students tied at the cutoff are shown, even if the list runs longer than N. Breaking a tie arbitrarily is precisely what looks unfair when marks are attached.

### 6.6 Void and recompute
The only correction mechanism. It applies uniformly to everyone who sat that quiz — no per-student adjustment and no excused status, which is what keeps it free of favouritism claims.

- Void is per `(session, question)`: `voided_at`, `voided_by`, required `void_reason`. Reversible; both actions audit-logged.
- Available **live** and **retroactively**.
- Voided during `SHOWING_STATS` → phones show "Question voided" instead of a verdict.
- **Cross-section propagation:** since all sections take the same bank version, voiding a question in one section's delivery prompts the staff member to apply it to the quiz's other deliveries. Default is to apply to all — a bad question is bad in every room, and leaving it live in one section breaks the comparability that combined standings depend on. Declining is allowed and recorded.
- `recompute_standings` excludes the question from correct counts, points, time, **and the denominator**, then cascades to session results and standings.
- **TA voids take effect immediately** (the live case demands it), notify owner and co-instructors, and are reversible by them. Immediate-but-visible-and-reversible buys operational speed without an unaccountable mark change.
- Exports mark voided questions explicitly. Students see voids in their own results — transparency is what actually prevents appeals.

**The live board is provisional; the published or exported standing is authoritative.** State this on the projector, or a student will screenshot a board that later changes.

### 6.7 Deliberately unhandled
**An individual student's connection or device failure has no remedy.** Voiding for the whole quiz is a blunt instrument for one phone dying at question 7; the student loses those questions and `drop_lowest_n` absorbs it at quiz granularity. This is a policy — "the rules are identical for everyone; device risk is yours" — stated here so it is a choice rather than a surprise.

The same applies to documented medical leave: with no excused status, a student missing four quizzes has only `drop_lowest_n`. Flagged in §18 as worth revisiting after one semester.

Note the distinction from §3.5: an **identity** failure always has a human remedy, because it's the platform's fault. A **device** failure does not, because it isn't.

**AC:** `core/scoring.ts` is unit-tested against fixtures covering zero elapsed, full elapsed, incorrect, unanswered, `SPEED_WEIGHT = 0`, a mid-question pause, a voided question, a missed quiz, an excluded quiz, an abandoned session, drop-lowest with tied candidates, a student who changed sections, a student admitted mid-session, and all tiebreak levels of both session rank and standing.

---

## 7. Sections and Quizzes

### 7.1 Sections
- A course has one or more sections, each with a name, an optional timetable note, and its own roster.
- Students belong to exactly one section per course.
- A section added mid-semester means its students hold zeros for prior quizzes; the dialog warns and suggests `drop_lowest_n` or per-quiz exclusion.

### 7.2 Quizzes
- A quiz belongs to a course, binds **one published bank version**, and carries `scheduled_for`, `counts_toward_standings` (default **true**), and a state (`planned` / `in_progress` / `complete`).
- One session per section delivers it. A quiz is `complete` when every section's session has `ENDED` or been marked skipped.
- **Same bank version for all sections.** Accepted trade: comparability across sections is preserved; a later section may learn answers from an earlier one.
- **Scheduling window warning:** if a quiz's section deliveries span more than a configurable window (default 24h), the scheduler warns. Not a block — visibility at the point of decision.
- Excluding a quiz from standings is a **quiz-level** action affecting all sections at once. Excluding one section's delivery would corrupt the combined comparison, so it is not offered.

### 7.3 Leak detection
Because the same bank version runs across sections at different times, the quiz analytics show **per-section accuracy side by side**. A markedly higher accuracy in a later-delivered section is the signal. One extra aggregate over existing data, and it matters more given combined standings — a leak advantages a whole section against the shared cutoff.

Per-student shuffling does not help here. It defeats "the answer is C" between neighbours, not "the answer to the entropy question is the third one" passed between sections, since they share option text.

### 7.4 Standings visibility
Course setting `standings_visibility`:

- **`live`** — students see the standing throughout the semester, computed over **complete quizzes only**. A quiz where any section has not yet delivered is held out, so Section A never appears to have banked points for a quiz Section B hasn't sat. This also avoids leaking which quizzes have already run. The board carries a persistent "provisional until end of semester" label, since voids and `drop_lowest_n` changes shift ranks in public.
- **`on_publish`** — students see nothing until the instructor publishes. **Publishing writes an immutable snapshot**, not just a flag; later voids or settings changes do not silently alter what students already saw. Re-publishing creates a new snapshot with its own timestamp, and the change is visible to students.

Under both settings, students see their own standing and the top 10 by name — never the full ranked list.

---

## 8. Student Experience

### 8.1 Join and access
Google sign-in → domain check → roster check → **section check** → session by 6-character code or QR.

- Domain fails → error, sign out, no request path.
- Roster fails → error with code, **"Request instructor access"** button (§3.5.1).
- Section mismatch → `ERR_WRONG_SECTION` with the correct section named, since this is a wrong-room mistake rather than an identity problem.
- Request approved mid-session → automatic re-bootstrap into the live quiz.

### 8.2 During a question
Shuffled options, synced countdown, tap to lock. On tap: immediate local lock, "Submitted" shown only after server acknowledgement — never before.

### 8.3 After reveal
Correct/Incorrect, points earned, peer distribution bars, running rank. Voided questions show as voided.

### 8.4 Leaderboard visibility
- Projector and phones show the **session top 10 by name**; all students tied at rank 10 are included even if the list runs longer.
- Every other student sees **only their own rank and percentile**.
- Public display name defaults to **first name + last initial** — recognisable to classmates, meaningfully less exposing than a full name on a projector, and free of the moderation burden free-text nicknames would create. The roster name stays authoritative in analytics and exports.
- `get_leaderboard_top(session_id)` returns names and scores for the top 10 only. Everything else in `session_participants` stays own-row-only, enforced by RLS.
- The cumulative board follows the same rule and is subject to §7.4.

### 8.5 Own history
A student sees their own per-quiz results and standing, **including which quizzes were dropped and why**. If drop-lowest is applied silently, students cannot check their own standing, and unexplained numbers are what generate appeals. Own row only.

---

## 9. Staff Dashboard (`/admin`)

### 9.1 Course, sections, members, roster
- Course settings: `per_quiz_marks_enabled`, `per_quiz_max_marks`, `cumulative_bonus_enabled`, `drop_lowest_n`, `cutoff_top_n`, `standings_visibility`, `schedule_window_warn_hours`.
- Sections: create, rename, view roster, move students between sections.
- Members: add/remove by email with a role. Blocked by §3.2's constraint.
- Roster: CSV drag-drop → `papaparse` → server-side preview (§3.4) → confirm → bulk upsert on `(section_id, email)`. Columns `name`, `bits_id`, optional `email`. Removing a student does not delete their historical answers.
- **Access requests:** pending queue with suggested matches and the four actions in §3.5.2. Badge count surfaces on the dashboard and the live control panel.
- **Changing `drop_lowest_n` retroactively reorders standings**, so it is audit-logged and shows an impact preview before saving.

### 9.2 Question bank builder
- Split-pane Markdown + LaTeX editor, live KaTeX preview at phone and projector widths.
- 2–6 options; **exactly one** correct (§5.4).
- **Per-question** `time_limit_ms` (5s–300s) and `base_points` (0–2000), each inheriting a bank default. Overriding one question affects no other.
- Reorder by drag, duplicate, import/export as JSON.
- Publish blocked by: <2 options, not exactly one correct, empty text, invalid LaTeX.
- **Versioning:** publishing creates an immutable version; a quiz binds to a version, never the mutable bank.
- Bank detail lists every member who has had access, with dates (§3.2).

**Decision:** KaTeX over MathJax — synchronous render, no layout shift on the projector, smaller trusted surface. `throwOnError: false`, `trust: false`.

### 9.3 Quiz schedule
Create a quiz → bind a published bank version → schedule one session per section. Shows delivery status per section, the scheduling-window warning, and the `counts_toward_standings` toggle. Pre-flight per session: section roster non-empty, ≥1 question, no other live session for that section.

### 9.4 Live control panel
Current question, `answered n / N`, countdown, **pending access request badge**, and: **Start · Force close · Reveal · Next · Pause · Skip · Void question · End**. Skip, Void, and End require confirmation; Void requires a reason and prompts for cross-section propagation. **Open Projector** launches §3.6's window.

### 9.5 Analytics
- **Quiz view:** per-section accuracy side by side (§7.3), delivery status, participation rate per section, per-question accuracy ascending (hardest first), mean response time, distractor analysis, void count.
- **Session view:** student × question grid — correct / incorrect / unanswered / voided per cell with points and elapsed time. Sortable, sticky headers, virtualised to 400 rows.
- **Section tracking:** mean accuracy and participation per section over time, so a lagging section is visible early rather than at the end of the semester.
- **Course standings:** cumulative table with the cutoff line, near-boundary flags, accuracy-only shadow rank, per-student dropped-quiz indicators, and a publish control (§7.4).

### 9.6 Exports
Owner and co-instructor only.
- **Session CSV:** `student_name, bits_id, email, section, correct_count, attempted_count, accuracy_pct, session_marks, total_points, total_time_ms, session_rank, q1_result, q1_points, q1_ms, …` with voided questions marked in the header.
- **Course CSV:** `student_name, bits_id, email, section, quizzes_eligible, quizzes_attended, quizzes_dropped, cum_correct, cum_points, mean_rank, standing, accuracy_only_rank, above_cutoff`.
- Filenames: `{course_code}_{yyyy-mm-dd}_{quiz_title}_{section}.csv` and `{course_code}_standings_{yyyy-mm-dd}.csv`.

---

## 10. Data Lifecycle

Retention is indefinite; deletion is instructor-controlled.

- **Soft delete** with `deleted_at`, `deleted_by`, `delete_reason`, and a 30-day recovery window before hard deletion.
- **Owner only**, for sessions, quizzes, and courses.
- **Deleting a quiz or session retroactively changes standings.** The confirmation dialog shows how many students' standing would shift and how many cross the cutoff, before committing. Audit-logged, triggers `recompute_standings`.
- Deleting one section's session leaves the quiz incomplete; the dialog offers to exclude the whole quiz instead, which is usually what's wanted.
- Course deletion cascades and requires typed confirmation.
- Declined and blocked access requests are retained for audit; they are the record of who was refused and why.
- An **export-and-purge** tool ships in Phase 4. Indefinite retention of names, BITS IDs, emails, and marks is a decision the institute may later revisit; building the tool now is cheap, needing it under time pressure is not.

---

## 11. Database Schema

```sql
courses              (id, course_code, course_name, created_at, deleted_at)
course_settings      (course_id, per_quiz_marks_enabled, per_quiz_max_marks,
                      cumulative_bonus_enabled, drop_lowest_n, cutoff_top_n,
                      standings_visibility, standings_published_at,
                      schedule_window_warn_hours)
                       standings_visibility IN ('live','on_publish')
course_members       (id, course_id, user_id, email, role, added_by, added_at)
                       role IN ('owner','co_instructor','ta')
                       UNIQUE(course_id, email)
sections             (id, course_id, name, timetable_note, created_at, deleted_at)
roster               (id, section_id, student_name, bits_id, email NOT NULL,
                      display_name, added_at, added_via, bound_by, bound_at,
                      moved_from_section_id,
                      UNIQUE(section_id, email))
                       added_via IN ('csv','manual','access_request')
                       CONSTRAINT: email NOT IN course_members of the same course
                       CONSTRAINT: one roster row per (course, email)
access_requests      (id, course_id, requester_email, requester_display_name,
                      submitted_bits_id, note, status, created_at,
                      resolved_by, resolved_at, decline_reason, bound_roster_id)
                       status IN ('pending','approved','declined','blocked')
                       UNIQUE(course_id, requester_email) WHERE status = 'pending'

question_banks       (id, course_id, title, default_time_limit_ms,
                      default_base_points, speed_weight, latency_grace_ms)
bank_versions        (id, bank_id, version_no, published_at, published_by,
                      is_published)
questions            (id, bank_version_id, order_index, text_md,
                      time_limit_ms, base_points)
question_options     (id, question_id, order_index, text_md, is_correct)
                       CHECK: exactly one is_correct per question
                       -- students hold NO privileges on these two tables

quizzes              (id, course_id, title, bank_version_id, scheduled_for,
                      counts_toward_standings DEFAULT true, state,
                      created_at, deleted_at, deleted_by, delete_reason)
                       state IN ('planned','in_progress','complete')
sessions             (id, quiz_id, section_id, join_code UNIQUE, state,
                      current_question_id, current_index, question_started_at,
                      deadline_at, next_question_start_at, paused_at,
                      paused_ms_total, reveal_payload jsonb, started_at,
                      ended_at, deleted_at, deleted_by, delete_reason)
                       UNIQUE(quiz_id, section_id)
session_questions    (session_id, question_id, order_index, snapshot jsonb,
                      started_at, closed_at, answered_count,
                      voided_at, voided_by, void_reason)
session_participants (session_id, student_id, display_name, joined_at,
                      last_seen_at, late_join, correct_count, total_points,
                      total_time_ms, session_rank, session_marks)
answers              (id, session_id, question_id, student_id, option_id,
                      server_received_at, elapsed_ms, is_correct, points_awarded,
                      UNIQUE(session_id, question_id, student_id))
course_standings     (course_id, student_id, quizzes_eligible, quizzes_attended,
                      quizzes_dropped, dropped_quiz_ids, cum_correct, cum_points,
                      mean_rank, standing, accuracy_only_rank, computed_at)
standings_snapshots  (id, course_id, published_at, published_by, payload jsonb)
session_progress     (session_id, answered_count, updated_at)   -- staff only
audit_log            (id, actor_id, action, course_id, quiz_id, session_id,
                      payload, at)
```

Indexes: `answers(session_id, question_id)`, `answers(session_id, student_id)`, `sessions(join_code)`, `sessions(quiz_id, section_id)`, `roster(section_id, email)`, `course_members(course_id, email)`, `access_requests(course_id, status)`, `session_participants(session_id, total_points DESC, total_time_ms ASC)`, `course_standings(course_id, standing)`.

Notes:
- `answers.is_correct`, `elapsed_ms`, `points_awarded` are written **only** by `advance_session` / `recompute_standings`, never at submit time.
- `roster.added_via` and `bound_by` record how each identity was resolved — CSV, manual entry, or an approved request. This is what makes an identity dispute answerable months later.
- `session_questions.snapshot` freezes wording, time limit, and base points, so editing a bank next semester cannot corrupt this semester's analytics.
- `course_standings` is materialised, recomputed on session end, void, delete, or settings change — never computed in the client.
- `standings_snapshots` backs `on_publish` visibility (§7.4).
- `audit_log` covers state transitions, voids, deletes, settings changes, member and section changes, section moves, access approvals and denials, publishes, and exports.

---

## 12. Realtime

| Channel | Subscribers | Payload | Frequency |
|---|---|---|---|
| `session:{id}` — `postgres_changes` on one `sessions` row | students, projector, staff | state + timing + reveal payload | ~2 writes per question |
| `progress:{id}` | staff, projector only | answered count | throttled ≤ 1 msg/sec |
| `lobby:{id}` | projector, staff | joined names | throttled, `LOBBY` only |
| `requests:{course_id}` | staff only | pending request count | on change, staff-scoped |

- Students subscribe to **exactly one row**, plus their own `access_requests` row while one is pending. Never to `answers`, `session_progress`, or `session_participants`.
- Realtime replication is enabled on `sessions` and `access_requests` **only**. Enabling it on `answers` would defeat §3.7.
- Progress is maintained by a trigger writing `session_progress`, debounced to 1 Hz. Per-question fan-out stays under 1,000 client messages at N=300, versus the ~90,000 a naive per-answer broadcast would produce.
- Standings are **not** realtime. They are recomputed on session end and fetched on demand.

---

## 13. Non-Functional Requirements

| Requirement | Target |
|---|---|
| Concurrent students per session | 400 |
| Sections per course | 10 |
| State change → phone render, p95 | ≤ 800 ms on campus Wi-Fi |
| Answer submission ack, p95 | ≤ 500 ms |
| Access request submit → staff badge update | ≤ 3 s |
| Approval → student in session | ≤ 3 s, no manual refresh |
| Countdown drift across devices | ≤ 250 ms |
| `recompute_standings`, 12 quizzes × 4 sections × 300 students | ≤ 5 s |
| Phone bundle, gzipped | ≤ 250 KB |
| Time to interactive, 4-year-old Android on 4G | ≤ 3 s |
| Projector | 1920×1080; legible at 15 m — question ≥ 44px, options ≥ 32px |
| Accessibility | WCAG 2.1 AA; options distinguishable without colour (letter + shape); ≥ 4.5:1 contrast |

---

## 14. Anti-Cheating Posture

**Prevented:** reading the answer key over the network; forged timestamps; changing an answer after reveal; duplicate submissions; non-roster, wrong-domain, and wrong-section access; **impersonation via Google display name**; a TA sitting the course they assist.

**Partially mitigated:** shoulder-surfing and verbal sharing within a room — per-student shuffling makes "the answer is C" useless to a neighbour.

**Accepted, with detection:** cross-section answer leakage, since all sections take the same bank version at different times. Surfaced by per-section accuracy comparison (§7.3) and the scheduling-window warning.

**Out of scope:** shared credentials, or one person on two devices. Detectable, not preventable. v1 ships an analytics flag (duplicate concurrent sessions for one identity; implausible sub-400ms correct streaks) surfaced to staff, with no automatic penalty.

Speed-decay scoring raises the payoff for the sub-400ms streak pattern, and since points break cumulative ties near the bonus cutoff (§6.4), that flag matters more here than under accuracy-only ranking.

The access request path is the one place a non-enrolled campus account can reach a course, which is why approval is a human decision, restricted to owner and co-instructor, rate-limited, and fully audited.

---

## 15. Acceptance Tests

**Security — CI, as a student JWT**
1. `select * from questions` → denied.
2. `select * from question_options` → denied.
3. `select * from answers where student_id <> me` → 0 rows.
4. `select * from session_participants where student_id <> me` → 0 rows.
5. `select * from roster where email <> me` → 0 rows.
6. `update answers …` → denied.
7. `update access_requests set status = 'approved'` → denied.
8. Wrong-domain JWT → `join_session` denied **and no request path offered**.
9. Right domain, not on roster → denied, request path offered.
10. Right domain, on roster, **wrong section** → `ERR_WRONG_SECTION`.
11. `advance_session` as a student → denied.
12. From `/project/:id`, no path reaches roster data, pending requests, or the pre-reveal answer key without re-auth.

**Identity**
13. **A Google display name matching a roster row grants no access on its own** — the account remains denied until a human approves.
14. Approval writes `roster.email` on the matched row; no parallel allow-list exists.
15. Approving an email already bound elsewhere in the course → rejected.
16. Approving an email belonging to a `course_members` row → `ERR_ROLE_CONFLICT`.
17. TA cannot approve, decline, or block a request.
18. Rate limits hold: one open request per course, three per day per student.
19. Approval mid-session admits the student within 3s with no manual refresh; already-closed questions score as unanswered.
20. Blocked requester cannot create a further request for that course.
21. Derivation rejects an ID matching no allow-listed pattern rather than guessing; the `email` column overrides derivation.

**Roles**
22. TA cannot export CSV, edit roster, change settings, publish standings, or delete.
23. Co-instructor cannot manage members or delete.
24. Adding a TA already on any section's roster → `ERR_ROLE_CONFLICT`; and the reverse.
25. A TA void takes effect immediately, notifies owner and co-instructors, and is reversible by them.

**Correctness**
26. `submit_answer` replayed 50× → one row.
27. Submit at `deadline + 1200ms` accepted; at `deadline + 3000ms` → `ERR_LATE`.
28. Forged early timestamp → identical points to the honest path.
29. Same student, 3 reloads → identical option order; two students → different orders.
30. Publishing a bank with zero or two correct options → rejected.
31. Per-question scoring matches fixtures, including `SPEED_WEIGHT = 0` and a mid-question pause.
32. Voiding removes the question from correct counts, points, time, **and the denominator**, and cascades to standings.
33. Cross-section propagation applies a void to every delivery when accepted, and records the decision when declined.
34. Standings build one slot per quiz per student, filled from their **own section's** delivery.
35. Standings compute all four levels **over retained slots only** — a dropped quiz must not influence the points or mean-rank tiebreak.
36. A missed quiz enters as a zero and is eligible to be dropped; an abandoned or excluded quiz is removed for everyone and consumes nobody's allowance.
37. Drop selection is deterministic when several slots tie as lowest.
38. `drop_lowest_n ≥ eligible quiz count` → rejected with a warning.
39. Session marks ignore speed entirely.
40. In `live` visibility, an incomplete quiz is excluded from the student-facing standing but present in the instructor's view.
41. In `on_publish`, a void after publication does not alter the snapshot students see until re-published.
42. A student moved between sections retains history and is evaluated against the new section's deliveries from the move date.
43. Reconnect after 20s offline across a question boundary → correct screen and cumulative points.
44. Illegal transition → `ERR_ILLEGAL_TRANSITION`; double-click Next → one advance.
45. Instructor tab killed mid-question → watchdog closes within 5s of deadline.
46. Deleting a quiz recomputes standings and reports how many students' standing shifts.

**Hygiene**
47. No vendor SDK import reachable from `ui/` or `core/`.

**Load**
48. 400 simulated clients, 12 questions, all submitting within 2s of question start → p95 ack ≤ 500 ms, zero lost answers, distribution totals exactly match stored rows.

---

## 16. Build Sequence

| Phase | Deliverable | Exit criterion |
|---|---|---|
| **0** | Schema (courses → sections → quizzes → sessions) + role model + RLS + `submit_answer` RPC + `core/` (state machine, scoring, quiz slots, drop-lowest, standings, shuffle, derivation, name similarity) + local Supabase | Tests 1–7, 13–18, 21–24 and 30–42 pass with **no UI at all** |
| 1 | Auth, sections, members, roster CSV, **access requests + approval**, bank builder | A course with two sections is set up, a bank authored, and a denied student admitted end to end |
| 2 | Quiz schedule, state machine, `advance_session`, phone, projector | 5-person manual run-through across two sections |
| 3 | Reveal, session results, leaderboard, reconnect, void + propagation | Tests 19–20, 25–29, 32–33, 43–45 pass |
| 4 | Standings, visibility modes, cutoff view, section analytics, exports, deletion, export-and-purge | Test 46 passes |
| 5 | Load test, pilot with one class of ~60 | Test 48 passes; zero P0 incidents |

**Phase 0 lands before any UI**, and carries the section/quiz hierarchy, the role model, and the whole scoring and standings engine. Retrofitting RLS, a role model, or the quiz-slot hierarchy onto a working frontend is how this class of project ships the answer key to the client.

**Access requests land in Phase 1, with the roster** — not later as a nicety. They are what converts a wrong derivation rule from a live-classroom incident into a ten-second fix, and they are the reason `[OPEN-1]` no longer blocks anything.

---

## 17. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Standings computed over the wrong slot set | Medium | **High — silently wrong marks** | Tests 34–36 are the most important in the suite |
| Contested bonus-mark cutoff | Medium | High | Accuracy-only shadow rank, near-boundary flags, ties shown in full, audit log (§6.5) |
| BITS ID → email rule incomplete | Medium | **Low** (was High) | Access requests + manual authorisation (§3.5); mandatory-email CSV fallback; `[OPEN-1]` now a refinement |
| Instructor approves the wrong person | Low | High — wrong student graded | Human confirmation with scored suggestions; `added_via` and `bound_by` recorded; approval audited and reversible |
| Cross-section answer leakage | Medium | Medium — advantages a whole section | Accepted; per-section accuracy comparison (§7.3), scheduling-window warning |
| Individual device failure with no remedy | Medium | Medium | Stated policy (§6.7); `drop_lowest_n` absorbs at quiz granularity; revisit after a semester |
| Campus Wi-Fi saturation with 300 phones | Medium | High | Polling fallback; 1500ms grace; 250 KB bundle; load test 48 |
| Realtime accidentally enabled on `answers` | Low | Critical — leaks the answer key | Explicit Phase 0 check; asserted by test 3 |
| TA is a student in the same course | Medium | High | Database constraint (§3.2), checked again at approval; tests 16, 24 |
| Access request queue used as a nuisance channel | Low | Low | Domain gate, rate limits, decline-and-block; test 18 |
| Quiz or session deleted without realising it moves the cutoff | Medium | High | Impact preview before commit; soft delete + 30-day recovery (§10) |
| Sections deliver unequal quiz counts | Medium | Medium | Quiz-slot model makes this structurally impossible; incomplete quizzes held out of student-facing standings |
| Projector machine left unlocked | Medium | Medium | Kiosk mode + idle lock (§3.6) |

---

## 18. Open Questions

- `[OPEN-1]` **Confirm the full BITS ID category → email prefix mapping** (higher degree `H` → `h` is confirmed; undergraduate, integrated, PhD, and transfer categories remain). **No longer blocking** — §3.5 covers any gap, and the mandatory-email CSV fallback covers the rest. Worth confirming to reduce manual approvals, not to unblock the build.
- `[OPEN-2]` Should a TA be assignable to specific sections rather than the whole course? Currently course-level; section-scoping is a small schema addition.
- `[OPEN-3]` Can a quiz's sections use different bank versions in exceptional cases (a section rescheduled a week later)? Currently no, by §7.2.
- `[OPEN-4]` Should students be notified of approval or decline by email, or is in-app status sufficient? In-app is assumed.
- `[OPEN-5]` Revisit after one semester: excused absences and per-student remedies (§6.7), currently deliberately unsupported.
- `[OPEN-6]` Does the export need a format matching the institute's gradebook import, or is generic CSV sufficient?

---

## Appendix A — Portability Notes (reference only)

**Not a v1 requirement.** These exist so a future port is a scoping exercise rather than archaeology.

### A.1 Coupling inventory

| Component | Supabase mechanism | Port difficulty | Self-hosted Postgres + Node | Firebase |
|---|---|---|---|---|
| Domain logic (`core/`) | Pure TypeScript | **None** | Verbatim | Verbatim |
| Schema & constraints | Standard Postgres | **Low** | Same DDL | Substantial remodel — no joins, no unique constraints, no partial unique index for the pending-request rule |
| RLS + role model | Postgres RLS | **High** | Same DDL; `auth.uid()` → session-scoped `SET LOCAL` claim | Full rewrite as rules; the field-hiding structure of §3.7 carries over unchanged and is why it works there too |
| `submit_answer` | PL/pgSQL | **Medium** | Same function, or ~40 lines of Node with an explicit transaction | Cloud Function; doc ID `{sid}_{qid}_{stid}` + create-only rule reproduces first-write-wins without a transaction |
| `advance_session`, `recompute_standings` | Edge Function over `core/` | **Low** | Node route — written against the Web Fetch API signature specifically so this holds | Cloud Function, same body |
| Realtime | `postgres_changes` | **Medium** | WebSocket server; `LISTEN/NOTIFY` if scaled out | `onSnapshot`; the 1 Hz progress debounce becomes mandatory given Firestore's sustained per-document write limit |
| Auth | Supabase Auth | **Medium** | Any OIDC library, normalised to `{ subject, email, displayName }` | Firebase Auth |
| Watchdog | `pg_cron` | **Low** | `setInterval` on an elected leader | Cloud Scheduler (60s floor, too coarse alone) **plus** a Cloud Task at `deadline_at + 3s` |
| Analytics & standings queries | Postgres aggregates | **Low → High** | Unchanged | Full rewrite; Firestore cannot express distractor analysis, per-section comparison, or standings without precomputation |
| Client SDK | `@supabase/*` | **Low** | Confined to `src/data/` — the single highest-leverage convention in this document |

### A.2 Why the §2.4 conventions matter
App-generated UUIDv7 means export/import preserves IDs, so no foreign-key remapping pass — the difference between a scripted migration and a multi-day one. ISO-8601 UTC strings round-trip through Firestore; native `Timestamp` objects do not. No enums and a flat schema keep the DDL portable. `data/` as sole SDK importer makes the blast radius knowable from a directory listing.

### A.3 Migration runbook
1. `exportSnapshot(scope)` → newline-delimited JSON per table.
2. Stand up the target; apply schema/rules from the repo.
3. `importSnapshot()` — IDs preserved, no remapping.
4. Port `data/`, the three server functions, and the policy layer. Rewrite analytics and standings queries.
5. **Parity gate:** run three real historical quizzes through both stacks and diff exported standings, including ranks, tiebreaks, and dropped-slot sets. The scoring code is shared, so any diff indicates a data or timing-fidelity bug — exactly what a migration introduces.
6. Cut over between class sessions, never during one.
7. Keep the old backend read-only for 30 days.

### A.4 Rough estimate
Supabase → self-hosted Postgres + Node: **2–3 weeks**, mostly RLS translation, realtime, and auth. Supabase → Firebase: **5–7 weeks**, because schema, security rules, and every analytics and standings query are rewrites rather than translations. Revisit whenever the coupling inventory is reviewed.
