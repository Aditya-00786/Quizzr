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
import { Button } from '../components/primitives.tsx'
import { CodeCells, Icon } from '../components/board.tsx'
import { DomainRejected, LoadingScreen, signedInName, useAuth } from '../auth/AuthProvider.tsx'
import { AuthScreen, SignInPanel } from '../auth/SignInPanel.tsx'

export function SignIn() {
  const navigate = useNavigate()
  const { identity, loading, signOut } = useAuth()

  if (loading) return <LoadingScreen />

  // The domain gate renders its own screen, before anything else and with no way
  // forward (§8.1).
  if (identity && !identity.domainOk) {
    return <DomainRejected email={identity.email} onSignOut={() => void signOut()} />
  }

  return (
    <AuthScreen>
      {!identity ? (
        <div className="card p-5">
          <SignInPanel audience="student" redirectTo="/" />
        </div>
      ) : (
        <JoinByCode
          signedInAs={signedInName(identity)}
          onSignOut={() => void signOut()}
          onJoin={(code) => navigate(`/join/${code}`)}
        />
      )}
    </AuthScreen>
  )
}

function JoinByCode({
  signedInAs,
  onSignOut,
  onJoin,
}: {
  signedInAs: string
  onSignOut: () => void
  onJoin: (code: string) => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)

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
        <h2 className="font-cond text-xl font-semibold">Join a quiz</h2>
        <p className="mt-1 text-[15px] text-ink-muted">Enter the 6-character code on the screen.</p>

        {/* Six fixed cells, the way the board shows a train number. The input is
            real and covers the cells, so the keyboard, paste and autofill all
            behave natively; the cells only draw what it holds. */}
        <label className="relative mt-5 block">
          <span className="sr-only">Join code</span>
          <CodeCells
            value={normalised}
            length={6}
            active={focused ? Math.min(normalised.length, 5) : null}
          />
          <input
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\s/g, '').slice(0, 6))
              setError(null)
            }}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            autoCapitalize="characters"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            inputMode="text"
            maxLength={6}
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'join-code-error' : undefined}
            className="absolute inset-0 h-full w-full cursor-text opacity-0"
          />
        </label>

        <p
          id="join-code-error"
          className="mt-3 flex min-h-5 items-center justify-center gap-1.5 text-[13px] text-bad"
          aria-live="polite"
        >
          {error && (
            <>
              <Icon name="cross" />
              {error}
            </>
          )}
        </p>

        <Button variant="primary" size="lg" className="mt-2 w-full" onClick={submit}>
          Join
          <Icon name="arrowRight" />
        </Button>
      </div>

      <div className="mt-6 flex items-center justify-between gap-3 text-[13px] text-ink-faint">
        <span className="truncate">Signed in as {signedInAs}</span>
        <button
          type="button"
          onClick={onSignOut}
          className="shrink-0 underline decoration-line-strong hover:text-ink-muted"
        >
          Sign out
        </button>
      </div>
    </>
  )
}
