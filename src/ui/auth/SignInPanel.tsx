/**
 * The one sign-in surface, used by both audiences (PRD §3.3, §8.1).
 *
 * There are two entry points and they are deliberately separate:
 *
 *   /       students. Sign in, then enter a join code.
 *   /admin  staff. Sign in, then the course dashboard.
 *
 * Separate entry points, but ONE authentication path: the same Google OAuth with
 * the same domain hint, and the same domain check in the database behind it. The
 * `audience` prop changes only the wording — nothing about it grants anything.
 * A student who signs in at /admin gets a dashboard with no courses on it,
 * because capability comes from course_members, not from which page they used.
 */

import { useEffect, useState, type ReactNode } from 'react'
import { devSignIn, signInWithGoogle } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import { Button, Field, Input, Notice } from '../components/primitives.tsx'
import { Wordmark } from '../components/board.tsx'

/**
 * The layout every pre-auth screen shares: vertically centred, phone-width, with
 * the product name and what it is.
 *
 * Extracted rather than repeated because these screens are reached from
 * different routes — `/`, `/admin`, and the domain rejection — and duplicated
 * class lists drift. They did: the staff sign-in was top-aligned and missing the
 * tagline while the student page was centred and had it.
 */
export function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-14">
      <header className="mb-10">
        <h1>
          <Wordmark className="text-[52px]" />
        </h1>
        <p className="mt-3 font-cond text-lg font-medium text-ink-muted">
          Live quizzing for BITS Pilani Goa.
        </p>
      </header>
      {children}
    </div>
  )
}

export function SignInPanel({
  audience,
  redirectTo,
  onSignedIn,
}: {
  audience: 'student' | 'staff'
  /** Where OAuth returns to. Must be a path this app serves. */
  redirectTo: string
  /** Dev sign-in only: OAuth reloads the page and needs no callback. */
  onSignedIn?: (() => void) | undefined
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const copy =
    audience === 'student'
      ? {
          heading: 'Sign in to join a quiz',
          detail: 'Use the Google account your campus email is on.',
        }
      : {
          heading: 'Staff sign in',
          detail: 'Courses you own, co-teach or assist will appear after you sign in.',
        }

  return (
    <div>
      <h2 className="font-cond text-xl font-semibold">{copy.heading}</h2>
      <p className="mt-1 text-[15px] text-ink-muted">{copy.detail}</p>

      <Button
        variant="primary"
        size="lg"
        className="mt-5 w-full"
        busy={busy}
        onClick={() => {
          setBusy(true)
          setError(null)
          void signInWithGoogle(redirectTo).catch((e: Error) => {
            setError(e.message)
            setBusy(false)
          })
        }}
      >
        Sign in with Google
      </Button>

      <p className="mt-3 text-center text-[13px] text-ink-faint">
        Campus accounts only (@{ALLOWED_EMAIL_DOMAIN}).
      </p>

      {error && (
        <Notice tone="bad" className="mt-3">
          {error}
        </Notice>
      )}

      {import.meta.env.DEV && <DevSignIn redirectTo={redirectTo} onSignedIn={onSignedIn} />}
    </div>
  )
}

/**
 * Development-only password sign-in.
 *
 * Google OAuth cannot be exercised against a local `supabase start` stack, and
 * the alternative is a surface nobody can log into while building it. Guarded by
 * import.meta.env.DEV, so it is removed from a production build by dead-code
 * elimination rather than by remembering to take it out.
 */
function DevSignIn({
  redirectTo,
  onSignedIn,
}: {
  redirectTo: string
  onSignedIn?: (() => void) | undefined
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const seeded = useSeededPersonas()

  function signIn(withEmail: string, withPassword: string) {
    setBusy(true)
    setError(null)
    void devSignIn(withEmail, withPassword)
      .then(() => {
        if (onSignedIn) onSignedIn()
        else window.location.assign(redirectTo)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }

  return (
    <details className="mt-8 rounded-card border border-dashed border-line-strong p-4">
      <summary className="board-label cursor-pointer">
        Dev sign-in (local only)
      </summary>
      <div className="mt-3 space-y-3">
        <Notice tone="warn" title="Development affordance">
          Present only in dev builds, so the app can be exercised against a local Supabase stack.
        </Notice>

        {/* One tap per seeded account. Typing f20230104@goa.bits-pilani.ac.in on
            a phone keyboard, once per persona, is the sort of friction that stops
            people from testing on the device that actually matters. */}
        {seeded && (
          <div>
            <p className="board-label">Seeded accounts</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {seeded.personas.map((p) => (
                <button
                  key={p.email}
                  type="button"
                  disabled={busy}
                  onClick={() => signIn(p.email, seeded.password)}
                  className="rounded-[3px] border border-line-strong px-2 py-1 text-left text-[12px] leading-tight hover:border-accent hover:bg-surface-raised disabled:opacity-50"
                  title={p.email}
                >
                  <span className="block font-medium">{p.name}</span>
                  <span className="block text-ink-faint">{p.label}</span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12px] text-ink-faint">
              Join code <span className="font-mono text-ink-muted">{seeded.joinCode}</span> · password{' '}
              <span className="font-mono text-ink-muted">{seeded.password}</span>
            </p>
          </div>
        )}

        <Field label="Email">
          <Input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Password" error={error}>
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
          />
        </Field>
        <Button className="w-full" busy={busy} onClick={() => signIn(email, password)}>
          Sign in
        </Button>
      </div>
    </details>
  )
}

interface SeededPersonas {
  password: string
  joinCode: string
  personas: Array<{ email: string; name: string; kind: string; label: string }>
}

/**
 * Reads the account list `scripts/seed-dev.mjs` writes.
 *
 * A fetched file rather than an env var, so re-seeding does not need the dev
 * server restarted. It is gitignored, so it is absent from a real build — and
 * this hook is only ever called from DEV-gated code, so the fetch is dead-code
 * eliminated in production regardless.
 */
function useSeededPersonas(): SeededPersonas | null {
  const [seeded, setSeeded] = useState<SeededPersonas | null>(null)

  useEffect(() => {
    let live = true
    void fetch('/dev-personas.json')
      .then((r) => (r.ok ? (r.json() as Promise<SeededPersonas>) : null))
      .then((data) => {
        // Vite serves index.html for unknown paths, so a missing file arrives as
        // HTML that json() rejects on — hence the catch, and the shape check.
        if (live && data && Array.isArray(data.personas)) setSeeded(data)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  return seeded
}
