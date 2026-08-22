/**
 * The projector view (PRD §3.6, §4.1, §13).
 *
 * Read-only public state ONLY. No controls, no roster, no answer key before
 * SHOWING_STATS, no other sessions, and no access requests — that last one
 * matters because the pending queue carries student emails, and this screen is
 * pointed at a lecture theatre.
 *
 * The lobby shows a COUNT of who has joined, never the names. It used to list
 * them, which was already in tension with "no roster" on a screen a whole room
 * is looking at, and became plainly wrong once display names went from "Aarav S."
 * to the full name. The names are not hidden here — they are not fetched, so the
 * projector never receives them.
 *
 * It runs under the running staff member's own session: no separate token, no
 * second identity (§3.6). Kiosk mode means no navigation is rendered; the only
 * way out is closing the window.
 *
 * Type sizes are set for 1920×1080 legible at 15 m — question ≥ 44px, options
 * ≥ 32px (§13). Those are the `projector-q` and `projector-o` scales.
 */

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  podiumDisplayOrder,
  podiumHeight,
  splitPodium,
  type PodiumEntry,
} from '@core/podium.ts'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { NotAuthorised, RequireCourseCapability } from '../auth/RequireStaff.tsx'
import { QRCodeSVG } from 'qrcode.react'
import {
  getLeaderboardTop,
  getLiveSession,
  getProgress,
  listSessionQuestions,
  watchSessionRow,
  type LeaderboardRow,
  type LiveSession,
  type SessionQuestion,
} from '@data/liveSession.ts'
import { useCountdown, useServerClock, formatSeconds } from '../hooks/useServerClock.ts'
import { MarkdownMath, preloadMathFonts } from '../components/MarkdownMath.tsx'
import { Spinner } from '../components/primitives.tsx'

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']
const IDLE_LOCK_MS = 30 * 60 * 1000

/**
 * §3.1 lists "launch and run sessions, open projector" as a capability, and this
 * route enforced none of it: anyone signed in who had the URL got the projector,
 * including students. That matters more here than the wording suggests — the
 * projector reveals the correct answer at SHOWING_STATS and shows the full
 * leaderboard, where a student's own screen shows the top ten.
 */
export function Projector() {
  const { sessionId = '' } = useParams()

  const meta = useQuery({
    queryKey: ['session-course', sessionId],
    queryFn: () => getLiveSession(sessionId),
    retry: false,
  })

  if (meta.isLoading) return <LoadingScreen />
  // Not visible is not distinguishable from not permitted, and should not be.
  if (meta.error || !meta.data) {
    return <NotAuthorised detail="This session is not available to your account." />
  }

  return (
    <RequireCourseCapability courseId={meta.data.courseId} capability="run_sessions">
      <ProjectorView sessionId={sessionId} />
    </RequireCourseCapability>
  )
}

function ProjectorView({ sessionId }: { sessionId: string }) {
  const { clock } = useServerClock()
  const [session, setSession] = useState<LiveSession | null>(null)
  const [questions, setQuestions] = useState<SessionQuestion[]>([])
  const [answered, setAnswered] = useState({ answered: 0, participants: 0 })
  const [leaders, setLeaders] = useState<LeaderboardRow[]>([])
  const [locked, setLocked] = useState(false)

  const refresh = useCallback(async () => {
    const next = await getLiveSession(sessionId)
    setSession(next)
    if (questions.length === 0) setQuestions(await listSessionQuestions(sessionId))
    if (next.state === 'LEADERBOARD' || next.state === 'ENDED') {
      setLeaders(await getLeaderboardTop(sessionId))
    }
  }, [sessionId, questions.length])

  useEffect(() => {
    // The projector renders maths at 48px, where a font swap is visible from the
    // back of the room.
    preloadMathFonts()
    void refresh()
    return watchSessionRow(sessionId, () => void refresh())
  }, [sessionId, refresh])

  // The joined count and the answered counter are the only polling this screen
  // does, and each is scoped to the state that shows it (§12).
  //
  // The lobby polls session_progress, not the participant list: it needs one
  // number, and asking for the roll would pull every student's name onto a
  // projector to render none of them.
  useEffect(() => {
    if (!session) return
    if (session.state === 'LOBBY') {
      const tick = () => void getProgress(sessionId).then(setAnswered)
      tick()
      const timer = window.setInterval(tick, 2000)
      return () => window.clearInterval(timer)
    }
    if (session.state === 'QUESTION_ACTIVE') {
      const tick = () => void getProgress(sessionId).then(setAnswered)
      tick()
      const timer = window.setInterval(tick, 1000)
      return () => window.clearInterval(timer)
    }
    return undefined
  }, [session?.state, sessionId])

  // §3.6 — idle auto-lock after 30 minutes in a terminal state, so a finished
  // quiz is not left on a screen in an empty room.
  useEffect(() => {
    if (!session) return
    if (session.state !== 'ENDED' && session.state !== 'ABANDONED') {
      setLocked(false)
      return
    }
    const timer = window.setTimeout(() => setLocked(true), IDLE_LOCK_MS)
    return () => window.clearTimeout(timer)
  }, [session?.state])

  const { remainingMs } = useCountdown(session?.deadlineAt ?? null, clock)
  const transition = useCountdown(session?.nextQuestionStartAt ?? null, clock)

  if (!session) {
    return (
      <Stage>
        <span className="flex items-center gap-4 text-3xl text-ink-muted">
          <Spinner className="h-8 w-8" /> Connecting
        </span>
      </Stage>
    )
  }

  if (locked) {
    return (
      <Stage>
        <div className="text-center">
          <p className="text-5xl font-semibold">Session closed</p>
          <p className="mt-4 text-2xl text-ink-muted">Reload to show it again.</p>
        </div>
      </Stage>
    )
  }

  const current = session.currentIndex !== null ? questions[session.currentIndex] : undefined

  switch (session.state) {
    case 'LOBBY':
      return <Lobby session={session} joined={answered.participants} />

    case 'QUESTION_ACTIVE':
      if (!current) return <Stage><p className="text-4xl">Loading…</p></Stage>
      return (
        <Stage>
          <Header
            left={`Question ${(session.currentIndex ?? 0) + 1} of ${questions.length}`}
            right={
              <span className="tabular text-6xl font-bold">{formatSeconds(remainingMs)}</span>
            }
          />
          {/* The question and nothing else. The options are on the phones, and
              splitting them this way is what makes being in the room matter: a
              shared join code delivers four options and no question.

              It also buys legibility. With the option list gone the question has
              the whole board, which is the thing §13 needs readable at 15 m. */}
          <div className="flex flex-1 items-center">
            <div className="text-projector-q font-semibold">
              <MarkdownMath source={current.snapshot.textMd} block />
            </div>
          </div>
          {/* Answered count only — never the distribution while the question is
              open, which would tell the room what to pick (§4.1). */}
          <Footer>
            <span className="tabular text-3xl">
              {answered.answered} of {answered.participants} answered
            </span>
          </Footer>
        </Stage>
      )

    case 'SHOWING_STATS': {
      if (!current) return <Stage><p className="text-4xl">Loading…</p></Stage>
      const payload = session.revealPayload
      const total = Math.max(1, ...Object.values(payload?.distribution ?? { x: 1 }))
      return (
        <Stage>
          <Header left={`Question ${(session.currentIndex ?? 0) + 1}`} right={null} />
          {payload?.voided ? (
            <p className="text-projector-q font-semibold text-warn">Question voided</p>
          ) : (
            <>
              <div className="text-4xl font-medium leading-tight">
                <MarkdownMath source={current.snapshot.textMd} block />
              </div>
              <ul className="mt-10 space-y-5">
                {current.snapshot.options.map((option, i) => {
                  const count = payload?.distribution[option.optionId] ?? 0
                  const isCorrect = payload?.correctOptionIds.includes(option.optionId) ?? false
                  return (
                    <li key={option.optionId} className="flex items-center gap-6">
                      <span
                        className={[
                          'flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border-2 text-projector-o font-bold',
                          isCorrect ? 'border-good bg-good text-white' : 'border-line-strong',
                        ].join(' ')}
                      >
                        {OPTION_LETTERS[i]}
                      </span>
                      {/* The text, not just the letter. Option order is
                          per-student (§5.2), so "B won" means nothing to a room
                          where no two phones agree on what B was — and now that
                          the options are not on the board during the question
                          either, this is the room's only sight of them. */}
                      <span className="w-2/5 shrink-0 text-3xl leading-tight">
                        <MarkdownMath source={option.textMd} />
                      </span>
                      <span className="h-14 flex-1 overflow-hidden rounded-lg bg-surface-sunken">
                        <span
                          className={[
                            'flex h-full items-center justify-center rounded-lg',
                            isCorrect ? 'bg-good' : 'bg-line-strong',
                          ].join(' ')}
                          // A minimum in rem, not per cent: what has to fit is
                          // the number, whose size is fixed, while a percentage
                          // floor means something different on a 1080p projector
                          // than on a laptop. At zero this leaves a short grey
                          // pill with the 0 centred in it.
                          style={{ width: `${(count / total) * 100}%`, minWidth: '3.75rem' }}
                        >
                          {/* Dark on the grey fill. White on #d4d4d8 is about
                              1.4:1 — invisible from the back of a lecture
                              theatre, which is the only place this is read. */}
                          <span
                            className={[
                              'tabular text-2xl font-bold',
                              isCorrect ? 'text-white' : 'text-ink',
                            ].join(' ')}
                          >
                            {count}
                          </span>
                        </span>
                      </span>
                      {/* The tick slot is always present, empty when the option
                          is wrong. Rendering it only on the correct row made
                          that row's flex-1 track narrower by the tick and its
                          gap — so two options on one vote each drew visibly
                          different bars, and the correct one looked like it had
                          fewer. Reserving the space keeps every track the same
                          width, which is what makes the lengths comparable at
                          all. */}
                      <span
                        aria-hidden={!isCorrect}
                        className="w-12 shrink-0 text-center text-4xl text-good"
                      >
                        {isCorrect ? '✓' : ''}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          <Footer>
            <span className="text-2xl text-ink-muted">
              {payload?.answered ?? 0} of {payload?.participants ?? 0} answered
            </span>
          </Footer>
        </Stage>
      )
    }

    case 'TRANSITION_COUNTDOWN':
      return (
        <Stage>
          <div className="flex h-full flex-col items-center justify-center">
            <p className="text-4xl text-ink-muted">Next question in</p>
            <p className="tabular mt-6 text-[10rem] font-bold leading-none">
              {formatSeconds(transition.remainingMs)}
            </p>
          </div>
        </Stage>
      )

    case 'LEADERBOARD':
    case 'ENDED':
      return (
        <Stage>
          <Header
            left={session.state === 'ENDED' ? 'Final standings' : 'Leaderboard'}
            right={null}
          />
          <Podium rows={leaders} />
          {/* Stated on the projector deliberately: without it a student
              screenshots a board that later changes (§6.6). */}
          <Footer>
            <span className="text-2xl text-ink-faint">
              Provisional — the published standing is the authoritative one
            </span>
          </Footer>
        </Stage>
      )

    case 'PAUSED':
      return (
        <Stage>
          <div className="flex h-full items-center justify-center">
            <p className="text-[8rem] font-bold text-ink-faint">Paused</p>
          </div>
        </Stage>
      )

    default:
      return (
        <Stage>
          <p className="text-5xl">Session {session.state.toLowerCase()}</p>
        </Stage>
      )
  }
}

function Lobby({ session, joined }: { session: LiveSession; joined: number }) {
  const joinUrl = `${window.location.origin}/join/${session.joinCode}`

  return (
    <Stage>
      <div className="grid h-full grid-cols-[1fr,auto] gap-16">
        <div className="flex flex-col">
          <p className="text-3xl text-ink-muted">{session.quizTitle}</p>
          <h1 className="mt-2 text-6xl font-bold">{session.sectionName}</h1>

          <p className="mt-16 text-3xl text-ink-muted">Join code</p>
          <p className="tabular mt-2 font-mono text-[9rem] font-bold leading-none tracking-[0.1em]">
            {session.joinCode}
          </p>

          <p className="mt-auto text-4xl">
            <span className="tabular font-bold">{joined}</span>
            <span className="text-ink-muted"> joined</span>
          </p>
        </div>

        <div className="flex flex-col items-center justify-center">
          <div className="rounded-2xl border-4 border-ink p-6">
            <QRCodeSVG value={joinUrl} size={340} level="M" />
          </div>
          <p className="mt-6 max-w-sm text-center text-2xl text-ink-muted">
            Scan, or go to {window.location.host} and enter the code
          </p>
        </div>
      </div>


    </Stage>
  )
}

function Stage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-screen w-screen flex-col bg-surface p-16 text-ink">
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  )
}

function Header({ left, right }: { left: string; right: React.ReactNode }) {
  return (
    <div className="mb-10 flex items-baseline justify-between">
      <span className="text-3xl font-medium uppercase tracking-wide text-ink-faint">{left}</span>
      {right}
    </div>
  )
}

/**
 * Top three on steps, the remainder as rows.
 *
 * The split is core/podium.ts, because the tie cases are what make it more than
 * a slice: two students on equal points are both rank 1 and nobody is rank 2, so
 * a podium built from the first three rows would hand out a second place nobody
 * earned.
 */
function Podium({ rows }: { rows: LeaderboardRow[] }) {
  const { steps, rest, crowded } = splitPodium(rows)

  // Too many tied inside the top three for three steps to hold legibly — early
  // in a quiz a whole cohort can share rank 1. A list is the better answer.
  if (crowded || steps.length === 0) return <LeaderRows rows={rows} from={1} />

  return (
    <div className="mt-2 flex flex-1 flex-col">
      <div className="flex items-end justify-center gap-8">
        {podiumDisplayOrder(steps).map((step) => (
          <div key={step.rank} className="flex min-w-0 flex-1 flex-col items-center">
            {/* Names above the block, so the tallest step does not push its own
                label off the top of the board. */}
            <div className="mb-4 w-full text-center">
              {/* Two things keep a long name centred over its step.
                  The column is flex-1 rather than w-1/4, so the three steps use
                  the whole board instead of 75% of it — at 1280 that is 360px a
                  step rather than 180, and "Venkataraman" (197px at this size)
                  fits on one line instead of overflowing.
                  And break-words as a backstop: a line WIDER than its box cannot
                  be centred — it overflows to the right — so a name that still
                  does not fit must break rather than sit off-centre. It only
                  triggers when the word genuinely cannot fit. */}
              {step.entries.map((entry) => (
                <p
                  key={entry.displayName}
                  className="break-words text-3xl font-semibold leading-tight"
                >
                  {entry.displayName}
                </p>
              ))}
              <p className="tabular mt-1 text-3xl text-ink-muted">
                {step.entries[0]!.correctCount}/{step.entries[0]!.deliveredCount}
              </p>
            </div>
            <div
              className={[
                'flex w-full items-start justify-center rounded-t-xl',
                step.rank === 1 ? 'bg-accent' : 'bg-line-strong',
              ].join(' ')}
              style={{ height: `${podiumHeight(step.rank) * 13}rem` }}
            >
              <span
                className={[
                  'tabular pt-4 text-[6rem] font-bold leading-none',
                  step.rank === 1 ? 'text-white' : 'text-ink',
                ].join(' ')}
              >
                {step.rank}
              </span>
            </div>
          </div>
        ))}
      </div>

      {rest.length > 0 && <LeaderRows rows={rest} from={4} className="mt-8" />}
    </div>
  )
}

function LeaderRows({
  rows,
  className = '',
}: {
  // Narrower than LeaderboardRow on purpose: a row needs a rank, a name and a
  // score, and nothing here should be able to print the points.
  rows: PodiumEntry[]
  /** Kept for readability at the call sites; the rank comes from the row. */
  from: number
  className?: string
}) {
  return (
    <ol className={`space-y-3 ${className}`}>
      {rows.map((row, i) => (
        <li
          key={`${row.rank}-${row.displayName}-${i}`}
          className="flex items-center gap-8 border-b border-line pb-3 text-4xl"
        >
          <span className="tabular w-16 shrink-0 font-bold text-ink-faint">{row.rank}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{row.displayName}</span>
          {/* Must match the phones in the room. Showing points here and
              fractions there would have the class comparing two different
              numbers for the same board. */}
          <span className="tabular shrink-0 font-bold">
            {row.correctCount}/{row.deliveredCount}
          </span>
        </li>
      ))}
    </ol>
  )
}

function Footer({ children }: { children: React.ReactNode }) {
  return <div className="mt-auto pt-10">{children}</div>
}
