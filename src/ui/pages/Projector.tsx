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
import { formatClock, useCountdown, useServerClock } from '../hooks/useServerClock.ts'
import { MarkdownMath, preloadMathFonts } from '../components/MarkdownMath.tsx'
import { cx } from '../components/primitives.tsx'
import { CodeCells, Icon, LetterCell, Roll, Stops } from '../components/board.tsx'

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
        <Centred>
          <span className="font-cond text-5xl font-semibold uppercase tracking-[0.1em] text-ink-muted">
            Connecting
          </span>
        </Centred>
      </Stage>
    )
  }

  if (locked) {
    return (
      <Stage>
        <Centred>
          <p className="font-cond text-6xl font-semibold">Session closed</p>
          <p className="mt-5 text-3xl text-ink-muted">Reload to show it again.</p>
        </Centred>
      </Stage>
    )
  }

  const current = session.currentIndex !== null ? questions[session.currentIndex] : undefined
  const total = questions.length || session.totalQuestions

  switch (session.state) {
    case 'LOBBY':
      return <Lobby session={session} joined={answered.participants} />

    case 'QUESTION_ACTIVE':
      if (!current) return <Stage><Centred><Waiting /></Centred></Stage>
      return (
        <Stage>
          <BoardHeader
            session={session}
            total={total}
            clock={
              <Roll
                value={formatClock(remainingMs)}
                className="led text-[8.5rem] text-accent"
              />
            }
          />
          {/* The question and nothing else. The options are on the phones, and
              splitting them this way is what makes being in the room matter: a
              shared join code delivers four options and no question.

              It also buys legibility. With the option list gone the question has
              the whole board, which is the thing §13 needs readable at 15 m. */}
          <div className="flex min-h-0 flex-1 items-center">
            <div className={cx('font-cond font-bold', questionSize(current.snapshot.textMd))}>
              <MarkdownMath source={current.snapshot.textMd} block />
            </div>
          </div>
          {/* Answered count only — never the distribution while the question is
              open, which would tell the room what to pick (§4.1). */}
          <Footer>
            <AnsweredMeter answered={answered.answered} of={answered.participants} />
          </Footer>
        </Stage>
      )

    case 'SHOWING_STATS': {
      if (!current) return <Stage><Centred><Waiting /></Centred></Stage>
      const payload = session.revealPayload
      const most = Math.max(1, ...Object.values(payload?.distribution ?? { x: 1 }))
      return (
        <Stage>
          <BoardHeader session={session} total={total} clock={null} />
          {payload?.voided ? (
            <Centred>
              <p className="flex items-center gap-6 font-cond text-projector-q font-semibold text-warn">
                <Icon name="alert" />
                Question voided
              </p>
              <p className="mt-5 text-3xl text-ink-muted">It scores nothing and counts for no one.</p>
            </Centred>
          ) : (
            <>
              <div className="max-w-[48ch] font-cond text-[2.5rem] font-medium leading-tight text-ink-muted">
                <MarkdownMath source={current.snapshot.textMd} block />
              </div>
              <ul className="mt-10 space-y-5">
                {current.snapshot.options.map((option, i) => {
                  const count = payload?.distribution[option.optionId] ?? 0
                  const isCorrect = payload?.correctOptionIds.includes(option.optionId) ?? false
                  return (
                    <li key={option.optionId} className="flex items-center gap-6">
                      <LetterCell
                        letter={OPTION_LETTERS[i] ?? '?'}
                        // Hollow-but-lit, not muted: from the back row a
                        // faint letter is no letter, and "which one was C"
                        // is the question the room is asking.
                        state={isCorrect ? 'correct' : 'idle'}
                        size="lg"
                      />
                      {/* The text, not just the letter. Option order is
                          per-student (§5.2), so "B won" means nothing to a room
                          where no two phones agree on what B was — and now that
                          the options are not on the board during the question
                          either, this is the room's only sight of them. */}
                      <span
                        className={cx(
                          'w-2/5 shrink-0 text-projector-o font-medium',
                          isCorrect ? 'text-ink' : 'text-ink-muted',
                        )}
                      >
                        <MarkdownMath source={option.textMd} />
                      </span>
                      <span className="h-20 flex-1 overflow-hidden bg-surface">
                        <span
                          className={cx(
                            'flex h-full items-center justify-center',
                            // The wrong fills stay a step down, so the most
                            // popular wrong answer never outshines the right one.
                            isCorrect ? 'bg-good' : 'bg-line-strong',
                          )}
                          // A minimum in rem, not per cent: what has to fit is
                          // the number, whose size is fixed, while a percentage
                          // floor means something different on a 1080p projector
                          // than on a laptop. At zero this leaves a short bar
                          // with the 0 centred in it.
                          style={{ width: `${(count / most) * 100}%`, minWidth: '6rem' }}
                        >
                          {/* Board-black on green (10:1), warm white on the
                              grey fill (5.2:1): both read from the back row. */}
                          <span
                            className={cx(
                              'led text-[3.5rem]',
                              isCorrect ? 'text-surface-sunken' : 'text-ink',
                            )}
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
                        className="flex w-56 shrink-0 items-center gap-3 font-cond text-4xl font-bold uppercase tracking-[0.06em] text-good"
                      >
                        {isCorrect && (
                          <>
                            <Icon name="check" className="text-5xl" />
                            Correct
                          </>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
          <Footer>
            <AnsweredMeter answered={payload?.answered ?? 0} of={payload?.participants ?? 0} />
          </Footer>
        </Stage>
      )
    }

    case 'TRANSITION_COUNTDOWN':
      return (
        <Stage>
          <BoardHeader session={session} total={total} clock={null} />
          <Centred>
            <p className="board-label text-3xl">Next question in</p>
            <Roll
              value={formatClock(transition.remainingMs)}
              className="led mt-8 text-[18rem] text-accent"
            />
          </Centred>
        </Stage>
      )

    case 'LEADERBOARD':
    case 'ENDED':
      return (
        <Stage>
          <div className="mb-10 flex items-baseline justify-between gap-8 border-b-2 border-line pb-6">
            <h1 className="font-cond text-6xl font-semibold">
              {session.state === 'ENDED' ? 'Final standings' : 'Leaderboard'}
            </h1>
            <span className="font-cond text-3xl font-medium text-ink-muted">{session.quizTitle}</span>
          </div>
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
          <BoardHeader session={session} total={total} clock={null} />
          <Centred>
            <p className="flex items-center gap-8 font-cond text-[8rem] font-semibold leading-none text-ink-muted">
              <Icon name="pause" className="text-accent" />
              Paused
            </p>
          </Centred>
        </Stage>
      )

    default:
      return (
        <Stage>
          <Centred>
            <p className="font-cond text-6xl font-semibold">
              Session {session.state.toLowerCase()}
            </p>
          </Centred>
        </Stage>
      )
  }
}

function Lobby({ session, joined }: { session: LiveSession; joined: number }) {
  const joinUrl = `${window.location.origin}/join/${session.joinCode}`

  return (
    <Stage>
      <div className="grid h-full grid-cols-[1fr,auto] gap-20">
        <div className="flex flex-col">
          <p className="font-cond text-4xl font-medium text-ink-muted">{session.quizTitle}</p>
          <h1 className="mt-2 font-cond text-7xl font-semibold">{session.sectionName}</h1>

          <p className="board-label mt-20 text-3xl">Join code</p>
          <CodeCells value={session.joinCode} size="xl" align="start" className="mt-6" />
          <span className="sr-only">{session.joinCode}</span>

          <div className="mt-auto flex items-baseline gap-5">
            <Roll value={String(joined)} className="led text-[7rem] text-accent" />
            <span className="font-cond text-5xl font-medium text-ink-muted">joined</span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center">
          {/* The code stays dark-on-light. Phone cameras read an inverted QR
              code unreliably, and a failed scan in a hall of sixty is sixty
              people typing the code instead. */}
          <div className="rounded-card bg-ink p-7">
            <QRCodeSVG value={joinUrl} size={360} level="M" bgColor="#f3efe6" fgColor="#0d0c0a" />
          </div>
          <p className="mt-7 max-w-sm text-center text-2xl text-ink-muted">
            Scan, or go to <span className="text-ink">{window.location.host}</span> and enter the
            code
          </p>
        </div>
      </div>
    </Stage>
  )
}

function Stage({ children }: { children: React.ReactNode }) {
  return (
    <div className="projector flex h-screen w-screen flex-col bg-surface-sunken px-16 py-12 text-ink">
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  )
}

function Centred({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center text-center">{children}</div>
}

function Waiting() {
  return (
    <span className="font-cond text-5xl font-semibold uppercase tracking-[0.1em] text-ink-muted">
      Loading
    </span>
  )
}

/**
 * The board's top row: which quiz, how far along it is, and — while a question
 * is open — the clock. The stop line is the same one every phone in the room
 * shows, at the size the back row needs.
 */
function BoardHeader({
  session,
  total,
  clock,
}: {
  session: LiveSession
  total: number
  clock: React.ReactNode
}) {
  const index = session.currentIndex
  return (
    // Fixed height, clock or no clock, so the board's top row sits in the same
    // place in every state and the room's eyes do not have to find it again.
    <div className="mb-10 flex h-[10.5rem] shrink-0 items-end gap-12 border-b-2 border-line pb-6">
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-5 font-cond text-3xl font-semibold uppercase tracking-[0.08em] text-ink-muted">
          {index !== null && (
            <span>
              Question <span className="text-ink">{index + 1}</span> of {total}
            </span>
          )}
          <span className="truncate text-ink-faint">{session.quizTitle}</span>
        </p>
        <Stops total={total} current={index} size="lg" className="mt-5" />
      </div>
      {/* The clock's slot is kept in every state, so the stop line is the same
          length whether a question is open or not. */}
      <div className="flex w-[15rem] shrink-0 justify-end">{clock}</div>
    </div>
  )
}

/** How many of the room have answered, as a count and a filling rule. */
function AnsweredMeter({ answered, of }: { answered: number; of: number }) {
  const fraction = of > 0 ? Math.min(1, answered / of) : 0
  return (
    <div className="flex items-center gap-8">
      <span className="flex shrink-0 items-baseline gap-4">
        <Roll value={String(answered)} className="led text-6xl text-accent" />
        <span className="font-cond text-3xl font-medium text-ink-muted">of {of} answered</span>
      </span>
      <span className="h-3 flex-1 bg-line" aria-hidden="true">
        <span
          className="block h-full bg-accent transition-[width] duration-300"
          style={{ width: `${fraction * 100}%` }}
        />
      </span>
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
      {/* Fixed-width steps on a base rule exactly as wide as they are, so a
          board with one or two finishers still reads as steps rather than a
          banner across the screen. 26rem a step is 416px: "Venkataraman
          Subramanian" wraps to two centred lines instead of overflowing. */}
      <div className="flex justify-center">
        <div className="flex items-end gap-8 border-b-[3px] border-accent-dim">
          {podiumDisplayOrder(steps).map((step) => (
            <div key={step.rank} className="flex w-[26rem] min-w-0 flex-col items-center">
              {/* Names above the block, so the tallest step does not push its own
                  label off the top of the board. */}
              <div className="mb-5 w-full text-center">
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
                    className="break-words font-cond text-4xl font-semibold leading-tight"
                  >
                    {entry.displayName}
                  </p>
                ))}
                <p className="mt-1 font-cond text-3xl font-medium text-ink-muted">
                  {step.entries[0]!.correctCount}/{step.entries[0]!.deliveredCount}
                </p>
              </div>
              <div
                className={cx(
                  'flex w-full items-start justify-center rounded-t-md border-[3px] border-b-0',
                  step.rank === 1 ? 'border-accent bg-accent' : 'border-accent-dim bg-accent-wash',
                )}
                style={{ height: `${podiumHeight(step.rank) * 13}rem` }}
              >
                <span
                  className={cx(
                    'led pt-5 text-[7rem]',
                    step.rank === 1 ? 'text-accent-ink' : 'text-accent',
                  )}
                >
                  {step.rank}
                </span>
              </div>
            </div>
          ))}
        </div>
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
    <ol className={className}>
      {rows.map((row, i) => (
        <li
          key={`${row.rank}-${row.displayName}-${i}`}
          className="flex items-center gap-10 border-b border-line py-3 text-4xl"
        >
          <span className="led w-20 shrink-0 text-right text-5xl text-accent">{row.rank}</span>
          <span className="min-w-0 flex-1 truncate font-cond font-semibold">{row.displayName}</span>
          {/* Must match the phones in the room. Showing points here and
              fractions there would have the class comparing two different
              numbers for the same board. */}
          <span className="shrink-0 font-cond font-semibold">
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

/**
 * The question owns the board, so its size is set by its length: a short
 * question is set monumental, a long one steps down until it fits — never
 * below §13's 44px floor.
 */
function questionSize(textMd: string): string {
  const n = textMd.length
  if (n <= 90) return 'text-[6.5rem] leading-[1.05]'
  if (n <= 170) return 'text-[5.25rem] leading-[1.08]'
  if (n <= 300) return 'text-[4.25rem] leading-[1.1]'
  return 'text-[3.25rem] leading-[1.15]'
}
