/**
 * Student join, and the access-request escape hatch (PRD §8.1, §3.5.1).
 *
 * Four failures, four screens, because they need four different responses:
 *
 *   ERR_DOMAIN         outsider      → error, sign out, NO request path
 *   ERR_NOT_ENROLLED   campus acct   → error + "Request instructor access"
 *   ERR_WRONG_SECTION  wrong room    → name their section; not an identity problem
 *   ERR_SESSION_CLOSED too late      → plain statement
 *   ERR_ENTRY_LOCKED   room closed   → point them at the instructor, not a queue
 *
 * P3: no student is ever permanently locked out by an automated rule. Every
 * identity failure has a human path to resolution, reachable from the phone,
 * during class.
 */

import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { joinSession, type JoinResult } from '@data/student.ts'
import { myRequestStatus, requestAccess, watchMyRequest, type MyRequestStatus } from '@data/accessRequests.ts'
import { Badge, Button, Field, Input, Notice, Spinner, Textarea } from '../components/primitives.tsx'
import { preloadMathFonts } from '../components/MarkdownMath.tsx'
import { Shape, Wordmark } from '../components/board.tsx'
import { useAuth } from '../auth/AuthProvider.tsx'
import { SignInPanel } from '../auth/SignInPanel.tsx'
import { StudentSession } from './StudentSession.tsx'
import { DomainRejected, LoadingScreen } from '../auth/AuthProvider.tsx'

export function StudentJoin() {
  const { joinCode = '' } = useParams()
  const navigate = useNavigate()
  const { identity, loading, signOut } = useAuth()
  const [result, setResult] = useState<JoinResult | null>(null)
  const [joining, setJoining] = useState(false)

  const attemptJoin = useCallback(async () => {
    setJoining(true)
    try {
      setResult(await joinSession(joinCode))
    } finally {
      setJoining(false)
    }
  }, [joinCode])

  useEffect(() => {
    if (identity?.domainOk) void attemptJoin()
  }, [identity?.domainOk, attemptJoin])

  // Warm the KaTeX fonts the moment the join link is opened, which is the
  // earliest idle moment there is: signing in, waiting in the lobby, and the
  // countdown between questions are all free, and the first question render is
  // not. Placing this in StudentSession was too late — that component only
  // mounts after a successful join.
  useEffect(() => {
    preloadMathFonts()
  }, [])

  if (loading) return <LoadingScreen />

  // A QR code goes straight here, so this page has to be able to sign a student
  // in and come back to the same join code.
  if (!identity) {
    return (
      <Shell code={joinCode}>
        <SignInPanel audience="student" redirectTo={`/join/${joinCode}`} />
      </Shell>
    )
  }

  // The domain gate comes before everything else, and offers no way forward.
  if (!identity.domainOk) {
    return <DomainRejected email={identity.email} onSignOut={() => void signOut()} />
  }

  if (joining || !result) {
    return <LoadingScreen label="Checking your enrolment" />
  }

  // Joined: hand over to the live session renderer, which follows the one
  // session row from the lobby through to the final card.
  if (result.ok) {
    return (
      <StudentSession
        sessionId={result.sessionId}
        studentId={result.studentId}
        displayName={result.displayName}
        courseCode={result.courseCode}
        quizTitle={result.quizTitle}
      />
    )
  }

  switch (result.error) {
    case 'ERR_NOT_ENROLLED':
      return (
        <RequestAccess
          joinCode={joinCode}
          courseId={result.courseId!}
          email={identity.email}
          displayName={identity.displayName}
          onAdmitted={() => void attemptJoin()}
        />
      )

    case 'ERR_WRONG_SECTION':
      return (
        <Shell code={joinCode}>
          {/* A wrong-room mistake, not an identity problem — so name the room
              rather than offering a request path. */}
          <Notice tone="warn" title="Wrong section">
            <p>
              This code is for another section. You are enrolled in{' '}
              <strong>{result.yourSection}</strong>.
            </p>
            <p className="mt-2">
              Ask for your own section's code. Error code{' '}
              <span className="font-mono">ERR_WRONG_SECTION</span>.
            </p>
          </Notice>
          <Button className="mt-4 w-full" onClick={() => navigate('/')}>
            Try another code
          </Button>
        </Shell>
      )

    case 'ERR_ENTRY_LOCKED':
      return (
        <Shell code={joinCode}>
          {/* Deliberately no request path. The instructor closed the room on
              purpose, so the remedy is to speak to them — queueing behind an
              automated rule would just look like the platform deciding. */}
          <Notice tone="warn" title="Entry is closed for this quiz">
            <p>
              Your instructor has stopped new students joining. If you were already in and got
              disconnected, this page will let you back in — so if you are seeing this, you had not
              joined yet.
            </p>
            <p className="mt-2">
              Speak to your instructor. Error code{' '}
              <span className="font-mono">ERR_ENTRY_LOCKED</span>.
            </p>
          </Notice>
          <Button className="mt-4 w-full" onClick={() => void attemptJoin()}>
            Try again
          </Button>
        </Shell>
      )

    case 'ERR_SESSION_CLOSED':
      return (
        <Shell code={joinCode}>
          <Notice tone="neutral" title="This quiz has finished">
            Results appear in your history once the instructor publishes them.
          </Notice>
          <Button className="mt-4 w-full" onClick={() => navigate('/')}>
            Back
          </Button>
        </Shell>
      )

    default:
      return (
        <Shell code={joinCode}>
          <Notice tone="bad" title="No quiz with that code">
            Check the code on the screen and try again. Error code{' '}
            <span className="font-mono">{result.error}</span>.
          </Notice>
          <Button className="mt-4 w-full" onClick={() => navigate('/')}>
            Try another code
          </Button>
        </Shell>
      )
  }
}

// ---------------------------------------------------------------------------

/**
 * §3.5.1 — nothing is queued until the student presses the button. An access
 * request is a deliberate act, not a side effect of a failed sign-in.
 */
function RequestAccess({
  joinCode,
  courseId,
  email,
  displayName,
  onAdmitted,
}: {
  joinCode: string
  courseId: string
  email: string
  displayName: string | null
  onAdmitted: () => void
}) {
  const [status, setStatus] = useState<MyRequestStatus | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [bitsId, setBitsId] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void myRequestStatus(courseId).then(setStatus)
  }, [courseId])

  // On approval the client re-bootstraps automatically and drops them into the
  // live session — no re-scan, no re-login (§3.5.1). §13 budgets 3s for this.
  useEffect(() => {
    if (!status?.exists || status.status !== 'pending') return
    return watchMyRequest(courseId, email, (next) => {
      setStatus(next)
      if (next.admitted) onAdmitted()
    })
  }, [courseId, email, status?.exists, status?.status, onAdmitted])

  if (status === null) return <LoadingScreen label="Checking for an existing request" />

  if (status.exists && status.status === 'pending') {
    return (
      <Shell code={joinCode}>
        <div className="flex items-center gap-2">
          <Spinner />
          <Badge tone="warn">Pending</Badge>
        </div>
        <h2 className="mt-4 text-[26px] font-black uppercase leading-tight">Waiting for your instructor</h2>
        <p className="mt-2 text-[15px] text-ink-muted">
          They can see your request on their screen. When they approve it, this page moves you
          straight into the quiz — no need to re-enter the code.
        </p>
        <p className="mt-4 text-[13px] text-ink-muted">
          Requested {new Date(status.createdAt!).toLocaleTimeString()} · keep this page open.
        </p>
      </Shell>
    )
  }

  if (status.exists && status.status === 'declined') {
    return (
      <Shell code={joinCode}>
        <Notice tone="bad" title="Request declined">
          {status.declineReason ? (
            <p>{status.declineReason}</p>
          ) : (
            <p>Speak to your instructor if you think this is a mistake.</p>
          )}
        </Notice>
        <Button className="mt-4 w-full" onClick={() => setShowForm(true)}>
          Request again
        </Button>
      </Shell>
    )
  }

  if (status.exists && status.status === 'blocked') {
    return (
      <Shell code={joinCode}>
        <Notice tone="bad" title="Requests are closed for this course">
          Speak to your instructor directly.
        </Notice>
      </Shell>
    )
  }

  if (!showForm) {
    return (
      <Shell code={joinCode}>
        <Notice tone="warn" title="You're not on this course's roster">
          {/* The email stays, and is the point: what failed is that THIS
              address is not on the roster. Naming them instead would hide the
              one fact they need in order to see whether they signed in with the
              wrong account. */}
          <p>
            Signed in as {displayName ? <strong>{displayName}</strong> : 'this account'},{' '}
            <span className="font-mono">{email}</span>. It is a valid campus account, but it does
            not match a student on this roster.
          </p>
          <p className="mt-2">
            Error code <span className="font-mono">ERR_NOT_ENROLLED</span>.
          </p>
        </Notice>
        <Button variant="primary" className="mt-4 w-full" onClick={() => setShowForm(true)}>
          Request instructor access
        </Button>
        <p className="mt-3 text-[13px] text-ink-muted">
          Your instructor sees the request immediately and can admit you mid-quiz.
        </p>
      </Shell>
    )
  }

  return (
    <Shell code={joinCode}>
      <h2 className="text-[26px] font-black uppercase leading-tight">Request access</h2>
      <p className="mt-2 text-[15px] text-ink-muted">
        This goes to your instructor with your name and email.
      </p>

      <div className="mt-4 space-y-3">
        <Field
          label="Your BITS ID"
          hint={
            emailHint(email) ??
            (displayName ? `Your Google name is "${displayName}"` : undefined)
          }
        >
          <Input
            value={bitsId}
            onChange={(e) => setBitsId(e.target.value.toUpperCase())}
            placeholder="2023A7PS0987G"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
          />
        </Field>
        <Field label="Anything they should know (optional)" error={error}>
          <Textarea
            rows={2}
            maxLength={280}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Added to this section last week"
          />
        </Field>
        <Button
          variant="primary"
          className="w-full"
          busy={busy}
          onClick={() => {
            setBusy(true)
            setError(null)
            void requestAccess({ joinCode, bitsId: bitsId || undefined, note: note || undefined })
              .then((response) => {
                if (response.ok) {
                  return myRequestStatus(courseId).then(setStatus)
                }
                setError(explainRequestError(response.error))
                return undefined
              })
              .catch((e: Error) => setError(e.message))
              .finally(() => setBusy(false))
          }}
        >
          Send request
        </Button>
      </div>
    </Shell>
  )
}

function explainRequestError(code?: string): string {
  switch (code) {
    case 'ERR_RATE_LIMITED':
      // §3.5.1 — three per day across all courses, so a stuck student stays
      // unblocked while the queue does not fill with noise.
      return 'You have sent the maximum number of requests for today. Speak to your instructor directly.'
    case 'ERR_BLOCKED':
      return 'Requests are closed for this course.'
    case 'ERR_ALREADY_ENROLLED':
      return 'You are already on this roster — try joining again.'
    case 'ERR_DOMAIN':
      return 'This account is not a campus account.'
    default:
      return `Could not send the request (${code ?? 'unknown error'}).`
  }
}

/**
 * §3.5.1 says the BITS ID is "pre-filled if derivable from their email". It is
 * not, in general: the ID carries a programme code that the email does not
 * (h20230987 could be 2023H120…, 2023H230…, and so on). Filling in a plausible
 * but wrong ID would be worse than an empty field — the instructor is matching
 * against a roster, and a confident-looking wrong ID is exactly what produces a
 * mis-binding.
 *
 * So the field starts empty and we show what the email genuinely does tell us,
 * which is enough for the instructor to recognise the student.
 */
function emailHint(email: string): string | null {
  const local = email.split('@')[0] ?? ''
  const match = /^[a-z](\d{4})(\d{4})$/.exec(local)
  if (!match) return null
  return `Your email suggests ${match[1]} intake, serial ${match[2]}`
}

function Shell({ code, children }: { code: string; children: React.ReactNode }) {
  return (
    <div className="relative mx-auto flex min-h-screen max-w-md flex-col overflow-hidden px-6 pb-12">
      <Shape kind="quarter" colour="yellow" size={120} className="absolute right-0 top-0" />
      <div className="relative flex items-baseline gap-4 pr-[110px] pt-9">
        <Wordmark className="text-[18px]" />
        <span className="text-[12px] font-bold uppercase tracking-[0.16em] text-ink-muted">Code {code}</span>
      </div>
      <div className="relative mt-24 border-t-[8px] border-ink pt-6">{children}</div>
    </div>
  )
}
