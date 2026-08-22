/**
 * The phone, during a live quiz (PRD §8.2, §8.3, §4.1).
 *
 * P1 — the client is a renderer, never a referee. This screen decides nothing:
 * not correctness, not timing, not whether a submission counted. It shows what
 * the server has already decided.
 *
 * Two consequences visible in the code below:
 *   - Choosing and submitting are two steps. A tap selects and can be changed;
 *     Submit sends it and is final. "Submitted" appears only after the server
 *     acknowledges, never on the tap (§8.2).
 *   - Once submitted, the question and its options are hidden until the question
 *     closes. There is nothing left to decide, and leaving it on screen invites
 *     re-reading it, comparing with a neighbour, or hunting for a way to change
 *     an answer that is already final.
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
  getMyAnswers,
  getSessionState,
  submitAnswer,
  watchSession,
  type ActiveQuestion,
  type PublicSessionState,
} from '@data/student.ts'
import { getLeaderboardTop, getOwnStanding, type LeaderboardRow, type OwnStanding } from '@data/liveSession.ts'
import { Badge, Button, Notice, Spinner } from '../components/primitives.tsx'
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

  // The most recent question stays behind after `question` is cleared, so the
  // reveal can show what the options actually SAID rather than just their
  // letters. The snapshot is already on the phone; the distribution payload
  // carries only option ids and counts, and widening it would put question text
  // on the wire twice.
  const [lastQuestion, setLastQuestion] = useState<ActiveQuestion | null>(null)

  // What this student sent and what the server took, per question. Kept locally
  // because the phone cannot read `answers` back — which is also what makes the
  // reveal a pure comparison with no extra query (§5.5).
  //
  // Every part of it is keyed by question id. It has to be: a session-wide flag
  // for "answer in flight" survives the instructor advancing and locks the
  // student out of the next question (core/answerState.ts).
  const [answers, setAnswers] = useState(noAnswers)

  // What the server already has for this student. Without this the reveal after
  // a reload tells them their answered question was unanswered — the component
  // state that remembered it is gone, and §3.7 gives no path to read `answers`
  // back, so the memory has to be restored deliberately. Also covers finishing
  // the quiz on a different phone.
  useEffect(() => {
    void getMyAnswers(sessionId)
      .then((rows) => {
        setAnswers((a) => applyAnswerEvent(a, { kind: 'hydrated', answers: rows }))
      })
      // A failure here costs the verdict on already-answered questions, not the
      // ability to answer the live one. Not worth blocking the screen for.
      .catch(() => undefined)
  }, [sessionId])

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
      if (active.ok) setLastQuestion(active)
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

  const select = useCallback(
    (optionId: string) => {
      if (!question) return
      setAnswers((a) =>
        applyAnswerEvent(a, { kind: 'selected', questionId: question.questionId, optionId }),
      )
    },
    [question],
  )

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
      // Submitted: the question goes away and the wait begins. Deciding is over.
      if (answerState.submitted) {
        return (
          <Frame code={joinCode}>
            <SubmittedView question={question} remainingMs={remainingMs} />
          </Frame>
        )
      }
      return (
        <Frame code={joinCode}>
          <QuestionView
            question={question}
            studentId={studentId}
            remainingMs={remainingMs}
            answerState={answerState}
            onSelect={select}
            onSubmit={submit}
          />
        </Frame>
      )

    case 'SHOWING_STATS':
      return (
        <Frame code={joinCode}>
          <RevealView
            session={session}
            pickedOptionId={pickedOptionIdFor(session, answers.accepted)}
            question={lastQuestion}
            studentId={studentId}
          />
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
  onSelect,
  onSubmit,
}: {
  question: ActiveQuestion
  studentId: string
  remainingMs: number | null
  answerState: QuestionAnswerState
  onSelect: (optionId: string) => void
  onSubmit: (optionId: string) => void
}) {
  const { selectedOptionId, sendingOptionId, refusedReason, locked } = answerState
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
          const isChosen = selectedOptionId === option.optionId
          return (
            <li key={option.optionId}>
              <button
                type="button"
                disabled={locked}
                onClick={() => onSelect(option.optionId)}
                aria-pressed={isChosen}
                className={[
                  'flex w-full items-start gap-3 rounded-md border px-4 py-3.5 text-left text-[15px] transition-colors',
                  isChosen
                    ? 'border-accent bg-accent-wash ring-1 ring-accent'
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
                    isChosen ? 'border-accent bg-accent text-white' : 'border-line-strong text-ink-muted',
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

      {/* The Submit button appears only once something is chosen, so the screen
          asks for one thing at a time: choose, then confirm. */}
      <div className="mt-5">
        {selectedOptionId ? (
          <Button
            variant="primary"
            className="w-full"
            busy={sendingOptionId !== null}
            disabled={locked}
            onClick={() => onSubmit(selectedOptionId)}
          >
            {sendingOptionId ? 'Submitting' : 'Submit answer'}
          </Button>
        ) : (
          <p className="py-2 text-center text-sm text-ink-faint">
            Choose an answer, then press Submit.
          </p>
        )}
      </div>

      <div className="mt-3 min-h-5 text-center text-sm" aria-live="polite">
        {refusedReason ? (
          <span className="text-bad">{explainSubmitError(refusedReason)}</span>
        ) : selectedOptionId && !locked ? (
          <span className="text-ink-faint">You can change your choice until you submit.</span>
        ) : null}
      </div>
    </div>
  )
}

/**
 * After submitting, and until the question closes.
 *
 * The question and its options are deliberately gone. Nothing about them is
 * actionable any more, and leaving them up invites re-reading, comparing with a
 * neighbour, or hunting for a way to change a final answer.
 *
 * The chosen option is not echoed here either. The reveal is seconds away and
 * shows it in full, against the correct answer and the rest of the room — so
 * repeating it now is a second thing to read that answers nothing the reveal
 * will not, and it puts the student's own answer back on a screen they were just
 * told to put down.
 */
function SubmittedView({
  question,
  remainingMs,
}: {
  question: ActiveQuestion
  remainingMs: number | null
}) {
  return (
    <div className="py-6">
      <div className="text-center">
        <p className="text-lg font-semibold text-good">✓ Answer submitted</p>
        <p className="mt-1 text-sm text-ink-muted">
          Question {question.index + 1} of {question.total}
        </p>
      </div>

      <div className="mt-10 text-center">
        <p className="text-sm text-ink-muted">Results in</p>
        <p className="tabular mt-1 text-5xl font-semibold">{formatSeconds(remainingMs)}</p>
        <p className="mt-4 text-xs text-ink-faint">
          Waiting for the rest of the room. You can put your phone down.
        </p>
      </div>
    </div>
  )
}

function RevealView({
  session,
  pickedOptionId,
  question,
  studentId,
}: {
  session: PublicSessionState
  pickedOptionId: string | null
  /** The question just closed, kept so the options can be shown in full. */
  question: ActiveQuestion | null
  studentId: string
}) {
  const payload = session.revealPayload as
    | {
        questionId: string
        correctOptionIds: string[]
        distribution: Record<string, number>
        answered: number
        participants: number
        voided: boolean
      }
    | null

  if (!payload) return <Loading label="Waiting for results" />

  // The retained question is only usable if it IS the one being revealed.
  // Without this check the option ids do not intersect the distribution keys and
  // every row is filtered away — an empty chart, which is worse than the letters
  // it was replacing. Reachable whenever the reveal is not for the last question
  // this phone saw: a reload landing straight in SHOWING_STATS, or a student
  // admitted mid-quiz.
  const shown = question && question.questionId === payload.questionId ? question : null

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
        <Distribution
          payload={payload}
          pickedOptionId={null}
          question={shown}
          studentId={studentId}
        />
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
      <Distribution
        payload={payload}
        pickedOptionId={pickedOptionId}
        question={shown}
        studentId={studentId}
      />
    </div>
  )
}

/**
 * How the room answered, with the options spelled out.
 *
 * Bar charts labelled A/B/C/D were unreadable here: the reveal arrives after the
 * question has been taken off screen, so there was nothing left to map a letter
 * back onto — and because the order is per-student (§5.2), a letter is not even
 * a shared reference with the person sitting next door.
 *
 * The text comes from the snapshot the phone already holds. The reveal payload
 * carries only option ids and counts, and it stays that way; the ordering here
 * follows the student's own shuffle so the list matches what they saw.
 */
function Distribution({
  payload,
  pickedOptionId,
  question,
  studentId,
}: {
  payload: { distribution: Record<string, number>; correctOptionIds: string[]; answered: number }
  pickedOptionId: string | null
  question: ActiveQuestion | null
  studentId: string
}) {
  const rows = useMemo(() => {
    const counts = payload.distribution
    // A student admitted mid-question has no snapshot to name the options with;
    // fall back to the payload's own order rather than showing nothing.
    if (!question) {
      return Object.keys(counts).map((optionId) => ({ optionId, textMd: null }))
    }
    return shuffleOptionsForStudent(question.options, studentId, question.questionId)
      .filter((o) => o.optionId in counts)
      .map((o) => ({ optionId: o.optionId, textMd: o.textMd }))
  }, [payload.distribution, question, studentId])

  const max = Math.max(1, ...Object.values(payload.distribution))
  const participants =
    'participants' in payload ? (payload as { participants: number }).participants : null

  return (
    <div className="mt-5">
      <p className="mb-2.5 text-xs font-medium uppercase tracking-wide text-ink-faint">
        How the room answered
      </p>
      <ul className="space-y-2.5">
        {rows.map((row, i) => {
          const count = payload.distribution[row.optionId] ?? 0
          const isCorrect = payload.correctOptionIds.includes(row.optionId)
          const isMine = row.optionId === pickedOptionId
          // The student's own wrong answer gets the same weight of treatment as
          // the right one, in red. Marking only the correct option left the
          // reader to work out by elimination which row was theirs, on the one
          // screen where that is the thing they came to find out.
          const isMyMistake = isMine && !isCorrect

          return (
            <li
              key={row.optionId}
              className={[
                'rounded-md border px-3 py-2.5',
                isCorrect
                  ? 'border-good bg-good-wash'
                  : isMyMistake
                    ? 'border-bad bg-bad-wash'
                    : 'border-line',
              ].join(' ')}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={[
                    'mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-semibold',
                    isCorrect
                      ? 'border-good text-good'
                      : isMyMistake
                        ? 'border-bad text-bad'
                        : 'border-line-strong text-ink-muted',
                  ].join(' ')}
                >
                  {OPTION_LETTERS[i]}
                </span>
                <span className="min-w-0 flex-1 text-sm">
                  {row.textMd === null ? (
                    <span className="text-ink-faint">Option {OPTION_LETTERS[i]}</span>
                  ) : (
                    <MarkdownMath source={row.textMd} />
                  )}
                </span>
                {/* "your answer" rather than "you", because on a red row the
                    bare pronoun could be read as naming who got it right. */}
                {isCorrect && (
                  <span className="shrink-0 text-xs font-medium text-good">
                    {isMine ? 'correct · your answer' : 'correct'}
                  </span>
                )}
                {isMyMistake && (
                  <span className="shrink-0 text-xs font-medium text-bad">your answer</span>
                )}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-sunken">
                  <span
                    className={[
                      'block h-full rounded-full',
                      isCorrect ? 'bg-good' : isMyMistake ? 'bg-bad' : 'bg-line-strong',
                    ].join(' ')}
                    style={{ width: `${(count / max) * 100}%` }}
                  />
                </span>
                <span className="tabular shrink-0 text-xs text-ink-muted">{count}</span>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-xs text-ink-faint">
        {payload.answered} of {participants ?? '—'} answered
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
