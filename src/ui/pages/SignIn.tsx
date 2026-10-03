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
 * Staff sign in at /admin instead. This is the page 300 phones open, and it
 * should ask them exactly one question, so the way to the staff sign-in is a
 * quiet line under the button, shown only before signing in — never a choice
 * of role at the top.
 */

import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { isValidJoinCode } from '@core/ids.ts'
import { Button } from '../components/primitives.tsx'
import { CodeCells, Icon, Shape } from '../components/board.tsx'
import {
  DomainRejected,
  LoadingScreen,
  signedInName,
  useAuth,
  useSignOut,
} from '../auth/AuthProvider.tsx'
import { AuthScreen, SignInPanel } from '../auth/SignInPanel.tsx'
import { ResumePrompt } from '../components/ResumePrompt.tsx'

export function SignIn() {
  const navigate = useNavigate()
  const { identity, loading } = useAuth()
  const signOut = useSignOut()

  if (loading) return <LoadingScreen />

  // The domain gate renders its own screen, before anything else and with no way
  // forward (§8.1).
  if (identity && !identity.domainOk) {
    return <DomainRejected email={identity.email} onSignOut={() => void signOut()} />
  }

  if (!identity) {
    return (
      <AuthScreen>
        <SignInPanel audience="student" redirectTo="/" />
      </AuthScreen>
    )
  }

  return (
    <AuthScreen variant="join" topLine={signedInName(identity)}>
      {/* A quiz they were in and is still running, offered back after a
          dropped connection or a fresh sign-in. */}
      <ResumePrompt />
      <JoinByCode onSignOut={() => void signOut()} onJoin={(code) => navigate(`/join/${code}`)} />
    </AuthScreen>
  )
}

function JoinByCode({
  onSignOut,
  onJoin,
}: {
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
      {/* One line on a laptop, so the sheet fits a 720px-tall screen and can
          be centred in it. */}
      <h2 className="display mt-20 text-[72px] lg:mt-6 lg:text-[64px]">
        Join{' '}
        <br className="lg:hidden" />
        code
      </h2>
      <p className="mt-4 text-[17px] leading-snug text-ink-muted">Six characters, from the screen at the front.</p>

      {/* Six black cells. The input is real and covers the cells, so the
          keyboard, paste and autofill all behave natively; the cells only draw
          what it holds. */}
      <label className="relative mt-10 block">
        <span className="sr-only">Join code</span>
        <CodeCells
          value={normalised}
          length={6}
          align="start"
          className="justify-between"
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
        className="mt-3 flex min-h-5 items-center gap-1.5 text-[14px] font-semibold text-bad"
        aria-live="polite"
      >
        {error && (
          <>
            <Icon name="cross" />
            {error}
          </>
        )}
      </p>

      <Button variant="primary" size="lg" className="mt-3 w-full" onClick={submit}>
        Join
        <Icon name="arrowRight" />
      </Button>

      <div className="mt-auto flex items-end justify-between pt-16 lg:pt-8">
        <span className="flex flex-col items-start gap-3">
          {/* Looking back is one tap away, but not where signing in lands:
              in class, the code is the thing a student came for. */}
          <Link
            to="/me"
            className="inline-flex items-center gap-1.5 text-[15px] font-bold underline decoration-2 underline-offset-4 hover:text-ink-muted"
          >
            Your courses and results
            <Icon name="arrowRight" />
          </Link>
          <button
            type="button"
            onClick={onSignOut}
            className="text-[15px] underline decoration-2 underline-offset-4 hover:text-ink-muted"
          >
            Sign out
          </button>
        </span>
        {/* The phone's one shape; on a laptop the composition is around the sheet. */}
        <Shape kind="circle" colour="red" size={60} className="lg:hidden" />
      </div>
    </>
  )
}
