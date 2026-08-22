/**
 * The phone, during a live quiz (PRD §8.2, §8.3, §4.1).
 *
 * P1 — the client is a renderer, never a referee. This screen decides nothing:
 * not correctness, not timing, not whether a submission counted. It shows what
 * the server has already decided.
 *
 * Two consequences visible in the code below:
 *   - "Submitted" appears only after the server acknowledges, never on tap
 *     (§8.2). The tap locks the UI locally so the student cannot double-answer,
 *     but the word itself waits for the round trip.
 *   - The verdict comes from comparing the student's own stored option_id
 *     against reveal_payload.correctOptionIds. The phone never learns which
 *     option is correct before the question closes, and never queries `answers`
 *     — which it could not read anyway.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { shuffleOptionsForStudent } from '@core/shuffle.ts'
import {
  answerStateFor,
  applyAnswerEvent,
  noAnswers,
  type QuestionAnswerState,
} from '@core/answerState.ts'
import {
  getActiveQuestion,
  getSessionState,
  submitAnswer,
  watchSession,
  type ActiveQuestion,
  type PublicSessionState,
} from '@data/student.ts'
import { getLeaderboardTop, getOwnStanding, type LeaderboardRow, type OwnStanding } from '@data/liveSession.ts'
import { Badge, Notice, Spinner } from '../components/primitives.tsx'
import { MarkdownMath, preloadMathFonts } from '../components/MarkdownMath.tsx'
import { useCountdown, useServerClock, formatSeconds } from '../hooks/useServerClock.ts'

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

interface Props {
  sessionId: string
  studentId: string
  displayName: string
  joinCode: string
}

export function StudentSession({ sessionId, studentId, displayName, joinCode }: Props) {
  const { clock } = useServerClock()
  const [session, setSession] = useState<PublicSessionState | null>(null)
  const [question, setQuestion] = useState<ActiveQuestion | null>(null)

  // What this student sent and what the server took, per question. Kept locally
  // because the phone cannot read `answers` back — which is also what makes the
  // reveal a pure comparison with no extra query (§5.5).
  //
  // Every part of it is keyed by question id. It has to be: a session-wide flag
  // for "answer in flight" survives the instructor advancing and locks the
  // student out of the next question (core/answerState.ts).
  const [answers, setAnswers] = useState(noAnswers)

  // Warmed on mount rather than only in LOBBY: a student admitted mid-quiz
  // arrives with a question already open, and they are the one person who cannot
  // afford to wait for a font.
  useEffect(() => {
    preloadMathFonts()
  }, [])

  const refresh = useCallback(async () => {
    const next = await getSessionState(sessionId)
    setSession(next)

    if (next?.state === 'QUESTION_ACTIVE') {
      const active = await getActiveQuestion(sessionId)
      setQuestion(active.ok ? active : null)
    } else if (next?.state !== 'PAUSED') {
      // Keep the question while paused so the screen does not flash empty.
      setQuestion(null)
    }
  }, [sessionId])

  useEffect(() => {
    void refresh()
    // Exactly one row, and the only subscription a student holds (§12).
    const stop = watchSession(sessionId, () => void refresh())
    // A poll as a safety net for campus Wi-Fi dropping the socket. §13 allows a
    // polling fallback; without it a lost socket means a phone stuck on a
    // question that closed minutes ago.
    const poll = window.setInterval(() => void refresh(), 5000)
    return () => {
      stop()
      window.clearInterval(poll)
    }
  }, [sessionId, refresh])

  const { remainingMs } = useCountdown(question?.deadlineAt ?? null, clock)
  const transition = useCountdown(session?.nextQuestionStartAt ?? null, clock)

  const submit = useCallback(
    async (optionId: string) => {
      if (!question) return
      const questionId = question.questionId
      // Immediate local lock so a second tap cannot land (§8.2).
      setAnswers((a) => applyAnswerEvent(a, { kind: 'sending', questionId, optionId }))
      try {
        const result = await submitAnswer({ sessionId, questionId, optionId })
        setAnswers((a) =>
          applyAnswerEvent(
            a,
            result.accepted
              ? { kind: 'accepted', questionId, optionId }
              : // Refused: the lock is released so the student can try again if
                // there is still time. ERR_LATE and ERR_NOT_ACTIVE are final.
                { kind: 'refused', questionId, reason: result.reason },
          ),
        )
      } catch {
        setAnswers((a) =>
          applyAnswerEvent(a, { kind: 'refused', questionId, reason: 'ERR_NETWORK' }),
        )
      }
    },
    [question, sessionId],
  )

  const answerState = answerStateFor(answers, question?.questionId ?? null)

  if (!session) return <Frame code={joinCode}><Loading label="Connecting" /></Frame>

  switch (session.state) {
    case 'LOBBY':
      return (
        <Frame code={joinCode}>
          <Notice tone="good" title="You're in">
            Waiting for the instructor to start.
          </Notice>
          <p className="mt-4 text-sm text-ink-muted">
            You'll appear on the board as <strong>{displayName}</strong>.
          </p>
        </Frame>
      )

    case 'QUESTION_ACTIVE':
      if (!question) return <Frame code={joinCode}><Loading label="Loading question" /></Frame>
      return (
        <Frame code={joinCode}>
          <QuestionView
            question={question}
            studentId={studentId}
            remainingMs={remainingMs}
            answerState={answerState}
            onPick={submit}
          />
        </Frame>
      )

    case 'SHOWING_STATS':
      return (
        <Frame code={joinCode}>
          <RevealView session={session} pickedOptionId={pickedOptionIdFor(session, answers.accepted)} />
        </Frame>
      )

    case 'TRANSITION_COUNTDOWN':
      return (
        <Frame code={joinCode}>
          <div className="py-8 text-center">
            <p className="text-sm text-ink-muted">Next question in</p>
            <p className="tabular mt-2 text-6xl font-semibold">
              {formatSeconds(transition.remainingMs)}
            </p>
          </div>
        </Frame>
      )

    case 'LEADERBOARD':
      return (
        <Frame code={joinCode}>
          <LeaderboardView sessionId={sessionId} />
        </Frame>
      )

    case 'PAUSED':
      return (
        <Frame code={joinCode}>
          <div className="py-10 text-center">
            <Badge tone="warn">Paused</Badge>
            <p className="mt-3 text-sm text-ink-muted">
              The instructor paused the quiz. Your time is not running.
            </p>
          </div>
        </Frame>
      )

    case 'ENDED':
      return (
        <Frame code={joinCode}>
          <FinalView sessionId={sessionId} />
        </Frame>
      )

    case 'ABANDONED':
      return (
        <Frame code={joinCode}>
          <Notice tone="neutral" title="This session was abandoned">
            It does not count toward your standing, and it uses none of your dropped-quiz
            allowance.
          </Notice>
        </Frame>
      )

    default:
      return <Frame code={joinCode}><Loading label="Waiting" /></Frame>
  }
}

// ---------------------------------------------------------------------------

function QuestionView({
  question,
  studentId,
  remainingMs,
  answerState,
  onPick,
}: {
  question: ActiveQuestion
  studentId: string
  remainingMs: number | null
  answerState: QuestionAnswerState
  onPick: (optionId: string) => void
}) {
  const { sendingOptionId, acceptedOptionId, refusedReason, locked } = answerState
  // §5.2 — deterministic per-student order, stable across reloads. The submitted
  // value is the option id; the display position is never transmitted.
  const options = useMemo(
    () => shuffleOptionsForStudent(question.options, studentId, question.questionId),
    [question.options, question.questionId, studentId],
  )

  const total = question.timeLimitMs
  const fraction = remainingMs !== null && total > 0 ? remainingMs / total : 1

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-xs font-medium uppercase tracking-wide text-ink-faint">
          Question {question.index + 1} of {question.total}
        </span>
        <span className="tabular text-xl font-semibold">{formatSeconds(remainingMs)}</span>
      </div>

      <div className="mb-4 h-1 overflow-hidden rounded-full bg-surface-sunken">
        <div
          className={`h-full transition-[width] duration-100 ${fraction < 0.25 ? 'bg-bad' : 'bg-accent'}`}
          style={{ width: `${Math.max(0, fraction * 100)}%` }}
        />
      </div>

      <div className="text-[17px] leading-snug">
        <MarkdownMath source={question.textMd} block />
      </div>

      <ul className="mt-5 space-y-2.5">
        {options.map((option, i) => {
          const isPicked =
            acceptedOptionId === option.optionId || sendingOptionId === option.optionId
          return (
            <li key={option.optionId}>
              <button
                type="button"
                disabled={locked}
                onClick={() => onPick(option.optionId)}
                aria-pressed={isPicked}
                className={[
                  'flex w-full items-start gap-3 rounded-md border px-4 py-3.5 text-left text-[15px] transition-colors',
                  isPicked
                    ? 'border-accent bg-accent-wash'
                    : locked
                      ? 'border-line opacity-50'
                      : 'border-line-strong active:bg-surface-sunken',
                ].join(' ')}
              >
                {/* Letter + border, so options are distinguishable without
                    colour (§13, WCAG 2.1 AA). */}
                <span
                  className={[
                    'mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs font-semibold',
                    isPicked ? 'border-accent text-accent' : 'border-line-strong text-ink-muted',
                  ].join(' ')}
                >
                  {OPTION_LETTERS[i]}
                </span>
                <span className="min-w-0 flex-1">
                  <MarkdownMath source={option.textMd} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="mt-5 min-h-6 text-center text-sm" aria-live="polite">
        {/* "Submitted" only after the server acknowledges — never on tap. */}
        {acceptedOptionId ? (
          <span className="font-medium text-good">✓ Submitted</span>
        ) : sendingOptionId ? (
          <span className="flex items-center justify-center gap-2 text-ink-muted">
            <Spinner /> Sending
          </span>
        ) : refusedReason ? (
          <span className="text-bad">{explainSubmitError(refusedReason)}</span>
        ) : (
          <span className="text-ink-faint">Tap an answer to lock it in</span>
        )}
      </div>
    </div>
  )
}

function RevealView({
  session,
  pickedOptionId,
}: {
  session: PublicSessionState
  pickedOptionId: string | null
}) {
  const payload = session.revealPayload as
    | {
        correctOptionIds: string[]
        distribution: Record<string, number>
        answered: number
        participants: number
        voided: boolean
      }
    | null

  if (!payload) return <Loading label="Waiting for results" />

  if (payload.voided) {
    return (
      <Notice tone="warn" title="Question voided">
        This question was removed for everyone. It scores nothing, and it does not count in the
        total either.
      </Notice>
    )
  }

  if (pickedOptionId === null) {
    return (
      <div>
        <Notice tone="neutral" title="No answer recorded">
          This one counts as unanswered.
        </Notice>
        <Distribution payload={payload} pickedOptionId={null} />
      </div>
    )
  }

  // The verdict is a local comparison. No extra query, and nothing about other
  // students.
  const correct = payload.correctOptionIds.includes(pickedOptionId)

  return (
    <div>
      <div
        className={[
          'rounded-md border px-4 py-5 text-center',
          correct ? 'border-good bg-good-wash' : 'border-bad bg-bad-wash',
        ].join(' ')}
      >
        <p className={`text-2xl font-semibold ${correct ? 'text-good' : 'text-bad'}`}>
          {correct ? '✓ Correct' : '✗ Incorrect'}
        </p>
      </div>
      <Distribution payload={payload} pickedOptionId={pickedOptionId} />
    </div>
  )
}

function Distribution({
  payload,
  pickedOptionId,
}: {
  payload: { distribution: Record<string, number>; correctOptionIds: string[]; answered: number }
  pickedOptionId: string | null
}) {
  const entries = Object.entries(payload.distribution)
  const max = Math.max(1, ...entries.map(([, n]) => n))

  return (
    <div className="mt-5">
      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-faint">
        How the room answered
      </p>
      <ul className="space-y-2">
        {entries.map(([optionId, count], i) => {
          const isCorrect = payload.correctOptionIds.includes(optionId)
          const isMine = optionId === pickedOptionId
          return (
            <li key={optionId} className="flex items-center gap-2 text-sm">
              <span className="w-4 shrink-0 text-xs font-medium text-ink-faint">
                {OPTION_LETTERS[i]}
              </span>
              <span className="h-4 flex-1 overflow-hidden rounded bg-surface-sunken">
                <span
                  className={`block h-full ${isCorrect ? 'bg-good' : 'bg-line-strong'}`}
                  style={{ width: `${(count / max) * 100}%` }}
                />
              </span>
              <span className="tabular w-8 shrink-0 text-right text-xs text-ink-muted">{count}</span>
              {isMine && <span className="shrink-0 text-xs text-accent">you</span>}
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-xs text-ink-faint">
        {payload.answered} of {'participants' in payload ? (payload as { participants: number }).participants : '—'}{' '}
        answered
      </p>
    </div>
  )
}

function LeaderboardView({ sessionId }: { sessionId: string }) {
  const [top, setTop] = useState<LeaderboardRow[] | null>(null)
  const [own, setOwn] = useState<OwnStanding | null>(null)

  useEffect(() => {
    void getLeaderboardTop(sessionId).then(setTop).catch(() => setTop([]))
    void getOwnStanding(sessionId).then(setOwn).catch(() => undefined)
  }, [sessionId])

  if (!top) return <Loading label="Loading leaderboard" />

  return (
    <div>
      {/* Own rank and percentile, which is all a student outside the top ten
          sees of the board (§8.4). */}
      {own?.rank && (
        <div className="mb-5 rounded-md border border-accent/20 bg-accent-wash px-4 py-3 text-center">
          <p className="tabular text-3xl font-semibold text-accent">#{own.rank}</p>
          <p className="mt-0.5 text-sm text-accent">
            of {own.participants}
            {own.percentile !== null && ` · top ${Math.max(1, Math.round(100 - own.percentile))}%`}
          </p>
          <p className="mt-1 text-xs text-accent/80">
            {own.correctCount} correct · {own.totalPoints} points
          </p>
        </div>
      )}

      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-faint">Top 10</p>
      <ol className="space-y-1">
        {top.map((row, i) => (
          <li
            key={`${row.rank}-${row.displayName}-${i}`}
            className="flex items-center gap-3 border-t border-line py-2 text-sm first:border-t-0"
          >
            <span className="tabular w-6 shrink-0 text-ink-faint">{row.rank}</span>
            <span className="min-w-0 flex-1 truncate">{row.displayName}</span>
            <span className="tabular shrink-0 font-medium">{row.totalPoints}</span>
          </li>
        ))}
      </ol>

      <p className="mt-4 text-xs text-ink-faint">
        The live board is provisional — voids and dropped quizzes can move it. The published
        standing is the authoritative one.
      </p>
    </div>
  )
}

function FinalView({ sessionId }: { sessionId: string }) {
  const [own, setOwn] = useState<OwnStanding | null>(null)

  useEffect(() => {
    void getOwnStanding(sessionId).then(setOwn).catch(() => undefined)
  }, [sessionId])

  return (
    <div className="text-center">
      <p className="text-sm font-medium">Quiz finished</p>
      {own?.rank ? (
        <>
          <p className="tabular mt-4 text-5xl font-semibold">#{own.rank}</p>
          <p className="mt-1 text-sm text-ink-muted">of {own.participants}</p>
          <dl className="mt-6 grid grid-cols-2 gap-3 text-left">
            <div className="rounded-md border border-line px-3 py-2">
              <dt className="text-xs text-ink-faint">Correct</dt>
              <dd className="tabular text-lg font-semibold">{own.correctCount}</dd>
            </div>
            <div className="rounded-md border border-line px-3 py-2">
              <dt className="text-xs text-ink-faint">Points</dt>
              <dd className="tabular text-lg font-semibold">{own.totalPoints}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="mt-3 text-sm text-ink-muted">Your results will appear in your history.</p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function pickedOptionIdFor(
  session: PublicSessionState,
  accepted: Record<string, string>,
): string | null {
  const payload = session.revealPayload as { questionId?: string } | null
  if (!payload?.questionId) return null
  return accepted[payload.questionId] ?? null
}

function explainSubmitError(reason: string): string {
  switch (reason) {
    case 'ERR_LATE':
      return 'Too late — the question had already closed.'
    case 'ERR_NOT_ACTIVE':
      return 'That question is no longer open.'
    case 'ERR_WRONG_SECTION':
      return 'This quiz belongs to another section.'
    case 'ERR_NOT_ENROLLED':
      return 'You are not on this course roster.'
    case 'ERR_BAD_OPTION':
      return 'Something went wrong with that option — try again.'
    case 'ERR_NETWORK':
      return 'Could not reach the server — try again.'
    default:
      return `Not accepted (${reason}).`
  }
}

function Loading({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-ink-muted">
      <Spinner /> {label}
    </div>
  )
}

function Frame({ code, children }: { code: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col px-5 py-6">
      <div className="mb-5 flex items-baseline justify-between">
        <span className="text-sm font-semibold">Quizzr</span>
        <span className="font-mono text-xs uppercase tracking-widest text-ink-faint">{code}</span>
      </div>
      <div className="flex-1">{children}</div>
    </div>
  )
}
