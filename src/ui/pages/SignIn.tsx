/**
 * The student entry point (PRD §8.1).
 *
 * Students only. Sign in first, then enter a join code — in that order, because
 * a code typed before signing in would be lost across the OAuth redirect, and
 * because every failure the code can produce (not enrolled, wrong section)
 * needs an identity to be reported against. Asking for the code first would let
 * a student type it, get bounced to Google, come back to an empty field, and
 * have learned nothing.
 *
 * Staff sign in at /admin instead. There is deliberately no staff affordance
 * here: this is the page 300 phones open, and it should ask them exactly one
 * question.
 */

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { isValidJoinCode } from '@core/ids.ts'
import { Button, Field, Input } from '../components/primitives.tsx'
import { DomainRejected, LoadingScreen, useAuth } from '../auth/AuthProvider.tsx'
import { SignInPanel } from '../auth/SignInPanel.tsx'

export function SignIn() {
  const navigate = useNavigate()
  const { identity, loading, signOut } = useAuth()

  if (loading) return <LoadingScreen />

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
      <div className="mb-10">
        <h1 className="text-2xl font-semibold tracking-tight">Quizzr</h1>
        <p className="mt-1 text-sm text-ink-muted">Live quizzing for BITS Pilani Goa.</p>
      </div>

      {!identity ? (
        <div className="card p-5">
          <SignInPanel audience="student" redirectTo="/" />
        </div>
      ) : !identity.domainOk ? (
        // The domain gate, before anything else, and with no way forward (§8.1).
        <DomainRejected email={identity.email} onSignOut={() => void signOut()} />
      ) : (
        <JoinByCode
          email={identity.email}
          onSignOut={() => void signOut()}
          onJoin={(code) => navigate(`/join/${code}`)}
        />
      )}
    </div>
  )
}

function JoinByCode({
  email,
  onSignOut,
  onJoin,
}: {
  email: string
  onSignOut: () => void
  onJoin: (code: string) => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)

  const normalised = code.trim().toUpperCase()

  function submit() {
    if (!isValidJoinCode(normalised)) {
      setError('A join code is 6 characters, letters and digits.')
      return
    }
    onJoin(normalised)
  }

  return (
    <>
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
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder="ABC123"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
              maxLength={6}
              autoFocus
              className="text-center text-xl font-semibold uppercase tracking-[0.3em] tabular"
              aria-label="Join code"
            />
          </Field>
          <Button variant="primary" className="w-full" onClick={submit}>
            Continue
          </Button>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between gap-3 text-xs text-ink-faint">
        <span className="truncate font-mono">{email}</span>
        <button type="button" onClick={onSignOut} className="shrink-0 underline hover:text-ink-muted">
          Sign out
        </button>
      </div>
    </>
  )
}
