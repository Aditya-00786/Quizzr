# Testing by hand, on a laptop and a phone

The load tests prove the database holds. They say nothing about what the thing
feels like to use with a thumb, which is the only way most of this will ever be
touched. This is how to drive it by hand.

Everything below runs against the **local** `supabase start` stack. Nothing here
touches the hosted project.

## One-time setup

Docker must be running, then:

```bash
npx supabase start
```

## Seed the demo course

```bash
npm run seed:dev
```

This wipes and recreates one demo course and nine accounts, then prints the
credentials. Re-run it whenever you want a clean slate — it is idempotent, and
it is the fastest way to undo a session you have made a mess of.

To remove it entirely:

```bash
npm run seed:clean
```

The script **refuses to run unless `VITE_SUPABASE_URL` is a loopback address.**
It creates and deletes auth users, and the hosted project has real student
accounts on it — that must not be one mistyped env var away.

## What gets created

| | |
|---|---|
| Course | `DEMO-CS-F211` — Data Structures & Algorithms, `drop_lowest_n = 1` |
| Sections | Section A (a session waiting in the lobby), Section B (no session) |
| Bank | 5 questions, published. Three carry LaTeX, one is deliberately long |
| Join code | **`MATH44`** (Section A) |
| Password | **`quizzr123`** — every account |

**Accounts**

| Email | Who | What it's for |
|---|---|---|
| `prof.demo@goa.bits-pilani.ac.in` | Prof. Anjali Rao | Owner. Everything, including deletion and settings. The only account that may create courses |
| `ta.demo@goa.bits-pilani.ac.in` | Vikram Shah | TA. Can run sessions; cannot delete, change settings, or create courses |
| `f20230101@…` | Aarav Sharma | Section A |
| `f20230102@…` | Diya Patel | Section A |
| `f20230103@…` | Kabir Nair | Section A |
| `f20230104@…` | Meera Iyer | Section A, dual degree — exercises the `B3A7 → f2023` mapping |
| `f20230105@…` | Rohan Das | **Section B.** Use `MATH44` to see `ERR_WRONG_SECTION` |
| `f20230199@…` | Ishaan Verma | Campus account, not on the roster → `ERR_NOT_ENROLLED` and the request-access flow |
| `outsider.demo@gmail.com` | Outside Person | Wrong domain → `ERR_DOMAIN`, with no way forward |

## Signing in

Google sign-in is not configured on the local stack (see
[google-sign-in.md](google-sign-in.md#testing-against-the-local-stack) to set it
up), so use **Dev sign-in** — the
dashed panel at the bottom of the sign-in card. It lists every seeded account as
a one-tap button, so you never type `f20230104@goa.bits-pilani.ac.in` on a phone
keyboard. It exists only in dev builds (`import.meta.env.DEV`) and is stripped
from a production bundle.

Students sign in at `/`, staff at `/admin`.

## On your laptop

```bash
npm run dev
```

Two windows side by side is the useful arrangement:

- `/admin` as `prof.demo@…` → open the course, find Quiz 1's session, run it
- `/` as a student → join with `MATH44`

Add `/project/<sessionId>` in a third window to see what the room sees.

## On your phone

The dev server must listen on more than loopback:

```bash
npm run dev -- --host
```

Vite prints a `Network:` URL. Open that on the phone, on the same Wi-Fi.

**Use the `Network:` address Vite prints, not one you assemble yourself.** A Mac
running Docker has virtual interfaces with routable-looking private addresses
that nothing else on the network can reach — that is a confusing ten minutes if
you pick the wrong one. `npm run seed:dev` prints the right one too, and skips
the virtual interfaces by name.

You do **not** need to edit `.env.local` for this. `.env.local` points Supabase
at `127.0.0.1`, which on a phone means the phone; so when the page is served
from any other address, the client talks to the page's own origin
(`src/data/client.ts`), and the dev server forwards Supabase's paths
(`/auth/v1`, `/rest/v1`, `/functions/v1`, `/realtime/v1`) to the local stack
(`vite.config.ts`). One config works on the laptop, a phone and through a tunnel,
and port 54321 never has to be reachable from the network. A hosted Supabase URL
is never rewritten or proxied.

If a phone shows a blank screen or "failed to fetch", check what it resolved:

```js
window.__quizzrSupabaseUrl
```

That should be the address in the phone's address bar. If it says `127.0.0.1`,
the page was served from `localhost` rather than the LAN address.

To open the app on a computer that is not on your Wi-Fi, see
[remote-access.md](remote-access.md) (ngrok).

## After resetting the database

`npx supabase db reset --local` re-runs every migration from scratch, which is
worth doing after a destructive one. Two things it destroys that nothing tells
you about:

- the watchdog configuration (see the SQL below), without which questions never
  auto-close and acceptance test 45 fails;
- the seeded demo, so re-run `npm run seed:dev`.

Seeding now needs the functions server, because it opens each section through
`create_session` rather than faking the draw. If it is not running the seed says
so and leaves the sessions to be opened from the panel.

## After restarting Docker

Two things do not survive `supabase stop` (or Docker quitting), and both fail in
ways that look like code bugs:

```bash
npx supabase functions serve
```

Without it, every Edge Function returns `503` at the gateway and 37 integration
tests fail.

```sql
select jsonb_pretty(public.configure_watchdog(
  'http://supabase_kong_Quizzr:8000/functions/v1/advance_session',
  '<local anon key>'));
```

`watchdog_auth_key` is not in a migration — it holds a key, so it is
configuration. Without it the watchdog gets `401` at the gateway and acceptance
test 45 fails. Expect `willPassGatewayAuth: true`.

## Running the test suites alongside

`npm run test:rls` and the load tests create their own disposable data under
narrow prefixes and delete it again, so they do **not** disturb the demo course —
verified, not assumed. You can leave a seeded session open in a browser while
they run.

## Worth actually trying

The things a test suite is bad at judging:

- **Answer a question with one thumb, standing up.** Are the option targets big
  enough, and is Submit reachable without shifting your grip? This is the single
  most important thing on this list.
- **Change your mind before submitting.** Tapping an option chooses it; only
  Submit sends it. Nothing should lock until then.
- **Watch the countdown on a phone and the projector at once.** They should
  agree — they are both driven by `deadline_at`, not by local timers.
- **Lock the phone mid-question, unlock it after the deadline.** §3.6 says the
  client resyncs from the session row; it should land on the right screen, not a
  stale question.
- **Turn Wi-Fi off, answer, turn it back on.** The answer should either land or
  fail visibly. Silence is the failure mode that matters.
- **Sign in as Rohan Das and use `MATH44`.** The wrong-section screen should name
  *his* section, not just refuse.
- **Sign in as Ishaan Verma and request access, then approve it as the prof.**
  He should land in the live quiz without re-entering the code.
- **Read the projector from across the room.** Fonts that are fine at desk
  distance are often not.
- **Try `/admin` as a student.** You should get "Nothing here for this account"
  and no New course button — signing in there grants nothing, and it is worth
  confirming that yourself.
- **Try creating a course as the TA.** Refused with `ERR_NOT_PLATFORM_STAFF`.
  Course creation is an allowlist (`platform_staff`), not a course role, so it
  does not follow from being staff on a course.

To let another account create courses:

```sql
select public.grant_course_creation('someone@goa.bits-pilani.ac.in', 'why');
```

Service role or psql only — deliberately not something the app can do.
