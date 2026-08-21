# Quizzr

Instructor-paced live quizzing platform for BITS Pilani Goa. Built to
[PRD v5.1](docs/prd-deltas.md#source), Supabase backend, React phone + projector
clients.

**Status: phases 0–5 built and verified against the hosted project.** Acceptance
test 48 passes at 400 concurrent clients; §13's standings budget passes with
roughly 10x headroom. What remains is the pilot — see
[docs/pilot-runbook.md](docs/pilot-runbook.md).

| Gate | Command | Last result |
|---|---|---|
| Lint, types, unit tests | `npm run verify` | 101 tests |
| RLS and behaviour, real JWTs | `npm run test:rls` (local) · `npm run test:hosted` | 92 tests |
| Load, acceptance test 48 | `npm run test:load` | p95 34–122 ms, 0 lost |
| Standings at semester scale | `npm run test:scale` | 223–545 ms vs 5 s target |
| SQL invariants | `supabase/checks/phase0_smoke.sql` | 8/8 |

Deviations from the PRD, and the reasoning behind each, are in
[docs/prd-deltas.md](docs/prd-deltas.md).

## Entry points

| Route | Audience |
|---|---|
| `/` | Students. Sign in, then enter a join code. |
| `/join/<code>` | Students, from a QR scan. Signs in and returns to the same code. |
| `/my/<courseId>` | Students. Own results and standing. |
| `/admin` | Staff. Sign in, then the course dashboard. |
| `/project/<sessionId>` | The projector, under the running staff member's session. |

The two sign-in surfaces are deliberately separate — `/` asks a phone exactly one
question, and staff bookmark `/admin` — but they share one authentication path
and one domain check. Signing in at `/admin` grants nothing: capability comes
from `course_members`, so a student who lands there sees a dashboard with no
courses on it.

## Layout

```
src/core/       Pure domain. State machine, scoring, quiz slots, drop-lowest,
                standings, shuffle, roster derivation, name similarity,
                validation. ZERO I/O, ZERO vendor imports — enforced by ESLint.
src/data/       The ONLY module that may import @supabase/*.
src/ui/         React. Imports core/ and data/ only.
supabase/       migrations/ — version controlled, applied with the CLI.
tests/          Vitest suites for core/, mapped to the PRD acceptance tests.
```

The import boundary is a lint rule, not a convention: `npm run lint` fails if
anything under `src/core/` or `src/ui/` reaches for the Supabase SDK
(acceptance test 47).

## Commands

```bash
npm run verify
```

Runs lint, typecheck and the full core test suite.

## Driving it by hand

```bash
npm run seed:dev
```

Seeds a demo course, a published bank, a session in the lobby and nine accounts
(students, a TA, an owner, and the three identity edge cases) into the local
stack, then prints the credentials. Dev sign-in lists them as one-tap buttons, so
testing on a real phone does not mean typing campus emails on a phone keyboard.

Full walkthrough, including how to reach the dev server from a phone:
[docs/local-testing.md](docs/local-testing.md).

## Connecting the hosted Supabase project

These two need your project credentials, so run them yourself rather than
handing the values over:

```bash
supabase login
```

```bash
supabase link --project-ref <your-project-ref>
```

Then apply the schema:

```bash
supabase db push
```

Before pushing, enable two extensions in the Supabase dashboard under
**Database → Extensions**: `pg_cron` (the question watchdog, §4.3) and `pg_net`
(lets the watchdog call `advance_session` when the runner's tab dies). The
migration degrades gracefully if `pg_cron` is missing — it logs a NOTICE and
skips scheduling instead of failing — but the watchdog will not run.

Copy `.env.example` to `.env` and fill in the two `VITE_` values from
**Project Settings → API**. The service-role key belongs in Edge Function
secrets, never in `.env` alongside the client keys.

## Verifying RLS against the live project

```bash
npm run test:rls
```

Runs acceptance tests 1–11, 13, 15–18, 20, 22–24, 26 and 27 with **real JWTs**,
one per persona: student in Section A, student in Section B, an unrostered
campus account, a wrong-domain account, a TA, a co-instructor and an owner.

This cannot be done from the SQL editor. The `postgres` role bypasses RLS, so
every one of these checks would report a false pass there.

Needs `SUPABASE_SERVICE_ROLE_KEY` in `.env` alongside the two `VITE_` values. It
writes to the live project — one course prefixed `quizzr-rls-harness`, seven auth
users, and their child rows — and deletes all of it in teardown, including
leftovers from an interrupted run.

## Verifying the security posture after a push

```bash
supabase db execute --linked -f supabase/checks/realtime_scope.sql
```

Every row must report `ok = true`. Realtime is enabled on `sessions` and
`access_requests` only; enabling it on `answers` would publish the answer key to
every phone in the room, which the risk register rates Critical.
