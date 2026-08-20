# Quizzr

Instructor-paced live quizzing platform for BITS Pilani Goa. Built to
[PRD v5.1](docs/prd-deltas.md#source), Supabase backend, React phone + projector
clients.

**Current phase: 0 — schema, role model, RLS, scoring engine. No UI yet.**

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

Runs lint, typecheck and the full core test suite — the Phase 0 gate.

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
