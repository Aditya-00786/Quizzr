/**
 * Sign-in and the landing choice (PRD §8.1).
 *
 * One screen for both audiences: a student types a join code, staff sign in.
 * Splitting them into separate entry points would mean a student who follows a
 * staff link, or vice versa, hits a dead end during a lecture.
 */

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { devSignIn, signInWithGoogle } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import { isValidJoinCode } from '@core/ids.ts'
import { Button, Field, Input, Notice } from '../components/primitives.tsx'
import { useAuth } from '../auth/AuthProvider.tsx'

export function SignIn() {
  const navigate = useNavigate()
  const { identity } = useAuth()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const normalised = code.trim().toUpperCase()

  function joinByCode() {
    if (!isValidJoinCode(normalised)) {
      setError('A join code is 6 characters, letters and digits.')
      return
    }
    navigate(`/join/${normalised}`)
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
      <div className="mb-10">
        <h1 className="text-2xl font-semibold tracking-tight">Quizzr</h1>
        <p className="mt-1 text-sm text-ink-muted">Live quizzing for BITS Pilani Goa.</p>
      </div>

      <div className="card p-5">
        <h2 className="text-[15px] font-semibold">Join a quiz</h2>
        <p className="mt-0.5 text-sm text-ink-muted">Enter the 6-character code on the screen.</p>

        <div className="mt-4 space-y-3">
          <Field label="Join code" error={error}>
            <Input
              value={code}
              onChange={(e) => {
                setCode(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => e.key === 'Enter' && joinByCode()}
              placeholder="ABC123"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
              maxLength={6}
              className="text-center text-xl font-semibold uppercase tracking-[0.3em] tabular"
              aria-label="Join code"
            />
          </Field>
          <Button variant="primary" className="w-full" onClick={joinByCode}>
            Continue
          </Button>
        </div>
      </div>

      <div className="my-8 flex items-center gap-4 text-xs uppercase tracking-wide text-ink-faint">
        <span className="h-px flex-1 bg-line" />
        staff
        <span className="h-px flex-1 bg-line" />
      </div>

      {identity ? (
        <Button variant="secondary" className="w-full" onClick={() => navigate('/admin')}>
          Continue as {identity.email}
        </Button>
      ) : (
        <Button
          variant="secondary"
          className="w-full"
          busy={busy}
          onClick={() => {
            setBusy(true)
            void signInWithGoogle('/admin').catch((e: Error) => {
              setError(e.message)
              setBusy(false)
            })
          }}
        >
          Sign in with Google
        </Button>
      )}
      <p className="mt-3 text-center text-xs text-ink-faint">
        Campus accounts only (@{ALLOWED_EMAIL_DOMAIN}).
      </p>

      {import.meta.env.DEV && <DevSignIn />}
    </div>
  )
}

/**
 * Local development only. Google OAuth cannot be exercised against a
 * `supabase start` stack, and the alternative is an admin surface nobody can log
 * into while building it. Removed from production builds by dead-code
 * elimination, not by remembering to take it out.
 */
function DevSignIn() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <details className="mt-10 rounded-md border border-dashed border-line-strong p-4">
      <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-ink-faint">
        Dev sign-in (local only)
      </summary>
      <div className="mt-3 space-y-3">
        <Notice tone="warn" title="Development affordance">
          Present only in dev builds so the admin surface can be exercised against a local Supabase
          stack.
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
              .then(() => navigate('/admin'))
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
