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
 *   - The question TEXT never reaches this screen while the question is open.
 *     It is on the projector; the phone carries the options. A student with a
 *     shared join code and no seat in the room gets four options and nothing to
 *     apply them to. Enforced in get_active_question, not here — hiding it in
 *     the client would leave it in the response.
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
  podiumDisplayOrder,
  podiumHeight,
  splitPodium,
  type PodiumEntry,
} from '@core/podium.ts'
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
  /** Shown in the header. The join code is spent once they are in. */
  courseCode: string
  quizTitle: string
}

export function StudentSession({
  sessionId,
  studentId,
  displayName,
  courseCode,
  quizTitle,
}: Props) {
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

  if (!session) return <Frame courseCode={courseCode} quizTitle={quizTitle}><Loading label="Connecting" /></Frame>

  switch (session.state) {
    case 'LOBBY':
      return (
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
          <Notice tone="good" title="You're in">
            Waiting for the instructor to start.
          </Notice>
          <p className="mt-4 text-sm text-ink-muted">
            You'll appear on the board as <strong>{displayName}</strong>.
          </p>
        </Frame>
      )

    case 'QUESTION_ACTIVE':
      if (!question) return <Frame courseCode={courseCode} quizTitle={quizTitle}><Loading label="Loading question" /></Frame>
      // Submitted: the question goes away and the wait begins. Deciding is over.
      if (answerState.submitted) {
        return (
          <Frame courseCode={courseCode} quizTitle={quizTitle}>
            <SubmittedView question={question} remainingMs={remainingMs} />
          </Frame>
        )
      }
      return (
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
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
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
          <RevealView
            session={session}
            pickedOptionId={pickedOptionIdFor(session, answers.accepted)}
            studentId={studentId}
          />
        </Frame>
      )

    case 'TRANSITION_COUNTDOWN':
      return (
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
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
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
          <LeaderboardView sessionId={sessionId} />
        </Frame>
      )

    case 'PAUSED':
      return (
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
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
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
          <FinalView sessionId={sessionId} />
        </Frame>
      )

    case 'ABANDONED':
      return (
        <Frame courseCode={courseCode} quizTitle={quizTitle}>
          <Notice tone="neutral" title="This session was abandoned">
            It does not count toward your standing, and it uses none of your dropped-quiz
            allowance.
          </Notice>
        </Frame>
      )

    default:
      return <Frame courseCode={courseCode} quizTitle={quizTitle}><Loading label="Waiting" /></Frame>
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

      {/* No question text: it is on the projector. Said plainly, because a
          phone showing only four options with no explanation looks broken. */}
      <p className="rounded-md border border-line bg-surface-sunken px-3 py-2.5 text-center text-sm text-ink-muted">
        The question is on the screen at the front.
      </p>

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
  studentId,
}: {
  session: PublicSessionState
  pickedOptionId: string | null
  studentId: string
}) {
  const payload = session.revealPayload as
    | {
        questionId: string
        /** Absent on payloads written before the question text was carried. */
        textMd?: string
        /** Absent on payloads written before the options were carried here. */
        options?: Array<{ optionId: string; orderIndex: number; textMd: string }>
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
        <QuestionStatement textMd={payload.textMd} className="mt-4" />
        <Distribution payload={payload} pickedOptionId={null} studentId={studentId} />
      </div>
    )
  }

  // The verdict is a local comparison. No extra query, and nothing about other
  // students.
  const correct = payload.correctOptionIds.includes(pickedOptionId)

  return (
    <div>
      {/* Verdict first. It is the one thing the student opened this screen to
          learn, and it should not be below a paragraph they have to read past. */}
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

      {/* Then the question. It was withheld while the question was open so that
          being in the room mattered; once closed, that reason is gone and a
          distribution over an unseen question is unreadable. */}
      <QuestionStatement textMd={payload.textMd} className="mt-4" />

      <Distribution payload={payload} pickedOptionId={pickedOptionId} studentId={studentId} />
    </div>
  )
}

/**
 * The question, on the stats screen.
 *
 * Absent on sessions revealed before the text was carried in the payload, in
 * which case the screen simply omits it rather than showing an empty box.
 */
function QuestionStatement({
  textMd,
  className = '',
}: {
  textMd: string | undefined
  className?: string
}) {
  if (!textMd) return null
  return (
    <div
      className={`rounded-md border border-line bg-surface-sunken px-3.5 py-3 text-[15px] leading-snug ${className}`}
    >
      <MarkdownMath source={textMd} block />
    </div>
  )
}

/**
 * How the room answered, with the options spelled out.
 *
 * The option text comes from the reveal payload, which carries the delivered
 * snapshot's options. That matters for more than convenience: the phone holds
 * the question only while it is ACTIVE, so after a reload there was nothing to
 * label the bars with and it fell back to bare letters — on a per-student
 * shuffled order, where a letter is not a shared reference with anyone.
 *
 * Ordered by this student's own shuffle so the list matches the screen they
 * answered on.
 */
function Distribution({
  payload,
  pickedOptionId,
  studentId,
}: {
  payload: {
    questionId: string
    options?: Array<{ optionId: string; orderIndex: number; textMd: string }>
    distribution: Record<string, number>
    correctOptionIds: string[]
    answered: number
  }
  pickedOptionId: string | null
  studentId: string
}) {
  const rows = useMemo(() => {
    const counts = payload.distribution
    const options = payload.options
    // Payloads written before the options were carried here. Sessions from
    // before the change still have to render, so fall back to letters.
    if (!options || options.length === 0) {
      return Object.keys(counts).map((optionId) => ({ optionId, textMd: null }))
    }
    return shuffleOptionsForStudent(options, studentId, payload.questionId)
      .filter((o) => o.optionId in counts)
      .map((o) => ({ optionId: o.optionId, textMd: o.textMd }))
  }, [payload.distribution, payload.options, payload.questionId, studentId])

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
                {/* Fixed width for the same reason as the projector's tick:
                    an unreserved count makes a one-digit row's bar longer than a
                    two-digit row's, for no reason a reader could guess. */}
                <span className="tabular w-6 shrink-0 text-right text-xs text-ink-muted">
                  {count}
                </span>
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
      {/* Own rank, which is all a student outside the top ten sees of the board
          (§8.4). No percentile: for whoever came last it read "top 100%", which
          is arithmetically true and reads as a joke at their expense — and the
          rank out of the participant count already says the same thing without
          needing to be decoded. */}
      {own?.rank && (
        <div className="mb-5 rounded-md border border-accent/20 bg-accent-wash px-4 py-3 text-center">
          <p className="tabular text-3xl font-semibold text-accent">#{own.rank}</p>
          <p className="mt-0.5 text-sm text-accent">of {own.participants}</p>
          <p className="mt-1 text-xs text-accent/80">
            {own.correctCount}/{own.deliveredCount} correct
          </p>
        </div>
      )}

      <p className="mb-2.5 text-xs font-medium uppercase tracking-wide text-ink-faint">Top 10</p>
      <TopThree rows={top} />

      <p className="mt-4 text-xs text-ink-faint">
        The live board is provisional — voids and dropped quizzes can move it. The published
        standing is the authoritative one.
      </p>
    </div>
  )
}

/**
 * Top three as steps, then rows.
 *
 * A phone-sized podium: the same rank grouping as the projector (core/podium.ts,
 * which is where the tie cases live) at a scale that fits 375px, so the two
 * screens tell the same story rather than two different ones.
 */
function TopThree({ rows }: { rows: LeaderboardRow[] }) {
  const { steps, rest, crowded } = splitPodium(rows)

  if (crowded || steps.length === 0) return <LeaderRows rows={rows} />

  return (
    <div>
      <div className="flex items-end justify-center gap-2">
        {podiumDisplayOrder(steps).map((step) => (
          <div key={step.rank} className="flex min-w-0 flex-1 flex-col items-center">
            <div className="mb-1.5 w-full text-center">
              {/* Names wrap rather than truncate. A step is a third of a phone
                  screen, and "Venkataraman ..." loses the surname — the exact
                  ambiguity full names were adopted to remove. A taller label
                  costs nothing here: the steps align on their bottoms.
                  Wrapping at spaces only; break-words would split the word. */}
              {step.entries.map((entry) => (
                <p key={entry.displayName} className="text-[13px] font-semibold leading-tight">
                  {entry.displayName}
                </p>
              ))}
              <p className="tabular text-xs text-ink-muted">
                {step.entries[0]!.correctCount}/{step.entries[0]!.deliveredCount}
              </p>
            </div>
            <div
              className={[
                'flex w-full items-start justify-center rounded-t-md',
                step.rank === 1 ? 'bg-accent' : 'bg-line-strong',
              ].join(' ')}
              style={{ height: `${podiumHeight(step.rank) * 4.5}rem` }}
            >
              <span
                className={[
                  'tabular pt-1.5 text-2xl font-bold leading-none',
                  step.rank === 1 ? 'text-white' : 'text-ink',
                ].join(' ')}
              >
                {step.rank}
              </span>
            </div>
          </div>
        ))}
      </div>

      {rest.length > 0 && (
        <div className="mt-4">
          <LeaderRows rows={rest} />
        </div>
      )}
    </div>
  )
}

function LeaderRows({ rows }: { rows: PodiumEntry[] }) {
  return (
    <ol className="space-y-1">
      {rows.map((row, i) => (
        <li
          key={`${row.rank}-${row.displayName}-${i}`}
          className="flex items-center gap-3 border-t border-line py-2 text-sm first:border-t-0"
        >
          <span className="tabular w-6 shrink-0 text-ink-faint">{row.rank}</span>
          <span className="min-w-0 flex-1 truncate">{row.displayName}</span>
          {/* Points order the board; the score a student can actually check is
              how many they got right, out of how many were asked. */}
          <span className="tabular shrink-0 font-medium">
            {row.correctCount}/{row.deliveredCount}
          </span>
        </li>
      ))}
    </ol>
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
          {/* One number, not two. A points total next to a rank invited
              arithmetic that does not work — the marks are accuracy-based
              (§6.3), so points explain the ORDER and nothing else. */}
          <dl className="mt-6 rounded-md border border-line px-3 py-2.5 text-left">
            <dt className="text-xs text-ink-faint">Correct</dt>
            <dd className="tabular text-lg font-semibold">
              {own.correctCount}/{own.deliveredCount}
            </dd>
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

/**
 * The in-quiz header: which course, which quiz.
 *
 * Neither line used to say anything. "Quizzr" is the product name, which the
 * student knows from having opened it, and the join code is spent the moment
 * they are in — it is typed once and never again. What is useful is what they
 * are sitting, which is also what they will name when they ask about a question
 * afterwards.
 */
function Frame({
  courseCode,
  quizTitle,
  children,
}: {
  courseCode: string
  quizTitle: string
  children: React.ReactNode
}) {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col px-5 py-6">
      <div className="mb-5 flex items-baseline justify-between gap-3">
        <span className="shrink-0 font-mono text-xs uppercase tracking-widest text-ink-muted">
          {courseCode}
        </span>
        <span className="min-w-0 truncate text-sm font-semibold">{quizTitle}</span>
      </div>
      <div className="flex-1">{children}</div>
    </div>
  )
}
