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

import { useState } from 'react'
import { devSignIn, signInWithGoogle } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import { Button, Field, Input, Notice } from '../components/primitives.tsx'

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
      <h2 className="text-[15px] font-semibold">{copy.heading}</h2>
      <p className="mt-0.5 text-sm text-ink-muted">{copy.detail}</p>

      <Button
        variant="primary"
        className="mt-4 w-full"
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

      <p className="mt-3 text-center text-xs text-ink-faint">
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

  return (
    <details className="mt-8 rounded-md border border-dashed border-line-strong p-4">
      <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-ink-faint">
        Dev sign-in (local only)
      </summary>
      <div className="mt-3 space-y-3">
        <Notice tone="warn" title="Development affordance">
          Present only in dev builds, so the app can be exercised against a local Supabase stack.
        </Notice>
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
        <Button
          className="w-full"
          busy={busy}
          onClick={() => {
            setBusy(true)
            setError(null)
            void devSignIn(email, password)
              .then(() => {
                if (onSignedIn) onSignedIn()
                else window.location.assign(redirectTo)
              })
              .catch((e: Error) => setError(e.message))
              .finally(() => setBusy(false))
          }}
        >
          Sign in
        </Button>
      </div>
    </details>
  )
}
