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
import { Button, Notice, cx } from '../components/primitives.tsx'
import { Icon, Lamp, LetterCell, Roll, Stops, type CellState } from '../components/board.tsx'
import { MarkdownMath, preloadMathFonts } from '../components/MarkdownMath.tsx'
import { formatClock, useCountdown, useServerClock } from '../hooks/useServerClock.ts'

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

  const frame = { courseCode, quizTitle }

  if (!session) return <Frame {...frame}><Loading label="Connecting" /></Frame>

  switch (session.state) {
    case 'LOBBY':
      return (
        <Frame {...frame}>
          <BoardMessage lamp title="You're in" detail="Waiting for the instructor to start.">
            <p className="mt-10 border-t border-line pt-5 text-[15px] text-ink-muted">
              You'll appear on the board as{' '}
              <strong className="font-semibold text-ink">{displayName}</strong>.
            </p>
          </BoardMessage>
        </Frame>
      )

    case 'QUESTION_ACTIVE':
      if (!question) return <Frame {...frame}><Loading label="Loading question" /></Frame>
      // Submitted: the question goes away and the wait begins. Deciding is over.
      if (answerState.submitted) {
        return (
          <Frame {...frame}>
            <SubmittedView question={question} remainingMs={remainingMs} />
          </Frame>
        )
      }
      return (
        <Frame {...frame}>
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
        <Frame {...frame}>
          <RevealView
            session={session}
            pickedOptionId={pickedOptionIdFor(session, answers.accepted)}
            studentId={studentId}
          />
        </Frame>
      )

    case 'TRANSITION_COUNTDOWN':
      return (
        <Frame {...frame}>
          <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
            <p className="board-label">Next question in</p>
            <Roll
              value={formatClock(transition.remainingMs)}
              className="led mt-4 text-[112px] text-accent"
            />
          </div>
        </Frame>
      )

    case 'LEADERBOARD':
      return (
        <Frame {...frame}>
          <LeaderboardView sessionId={sessionId} />
        </Frame>
      )

    case 'PAUSED':
      return (
        <Frame {...frame}>
          <BoardMessage
            icon="pause"
            title="Paused"
            detail="The instructor paused the quiz. Your time is not running."
          />
        </Frame>
      )

    case 'ENDED':
      return (
        <Frame {...frame}>
          <FinalView sessionId={sessionId} />
        </Frame>
      )

    case 'ABANDONED':
      return (
        <Frame {...frame}>
          <Notice tone="neutral" title="This session was abandoned">
            It does not count toward your standing, and it uses none of your dropped-quiz
            allowance.
          </Notice>
        </Frame>
      )

    default:
      return <Frame {...frame}><Loading label="Waiting" /></Frame>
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
  const low = fraction < 0.25

  return (
    <div className="flex flex-1 flex-col">
      <QuestionHeader
        index={question.index}
        total={question.total}
        remainingMs={remainingMs}
        fraction={fraction}
        low={low}
      />

      {/* No question text: it is on the projector. Said plainly, because a
          phone showing only four options with no explanation looks broken. */}
      <p className="mt-5 flex items-center gap-2 text-[15px] text-ink-muted">
        <Icon name="projector" className="text-lg text-ink-faint" />
        The question is on the screen at the front.
      </p>

      {/* One board, ruled into rows — not four floating tiles. The chosen row
          lights its cell and takes the amber wash; nothing else moves. */}
      <ul className="mt-4 overflow-hidden rounded-card border border-line bg-surface">
        {options.map((option, i) => {
          const isChosen = selectedOptionId === option.optionId
          const cell: CellState = isChosen ? 'chosen' : locked ? 'muted' : 'idle'
          return (
            <li key={option.optionId} className="border-t border-line first:border-t-0">
              <button
                type="button"
                disabled={locked}
                onClick={() => onSelect(option.optionId)}
                aria-pressed={isChosen}
                className={cx(
                  'flex min-h-16 w-full items-center gap-4 px-3.5 py-3 text-left text-[17px] leading-snug transition-colors duration-150',
                  isChosen
                    ? 'bg-accent-wash'
                    : locked
                      ? 'opacity-50'
                      : 'active:bg-surface-raised',
                )}
              >
                {/* Letter in a fixed cell, so options are distinguishable
                    without colour (§13, WCAG 2.1 AA). */}
                <LetterCell letter={OPTION_LETTERS[i] ?? '?'} state={cell} />
                <span className="min-w-0 flex-1">
                  <MarkdownMath source={option.textMd} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {/* Submit is always there and always in the same place, under the thumb.
          It stays unlit until something is chosen, so the screen still asks for
          one thing at a time — choose, then confirm — without the button
          appearing out of nowhere and moving the layout. */}
      <div className="sticky bottom-0 -mx-5 -mb-6 mt-auto bg-surface-sunken px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5">
        <Button
          variant="primary"
          size="lg"
          className="w-full"
          busy={sendingOptionId !== null}
          disabled={locked || !selectedOptionId}
          onClick={() => selectedOptionId && onSubmit(selectedOptionId)}
        >
          {sendingOptionId ? 'Submitting' : 'Submit answer'}
        </Button>

        <p className="mt-2.5 min-h-5 text-center text-[14px]" aria-live="polite">
          {refusedReason ? (
            <span className="inline-flex items-center gap-1.5 text-bad">
              <Icon name="cross" />
              {explainSubmitError(refusedReason)}
            </span>
          ) : selectedOptionId && !locked ? (
            <span className="text-ink-faint">You can change your choice until you submit.</span>
          ) : (
            <span className="text-ink-faint">Choose an answer, then submit.</span>
          )}
        </p>
      </div>
    </div>
  )
}

/**
 * Where the student is, and how long they have: the stop line on the left, the
 * clock on the right, and a single rule under both that drains as time runs.
 */
function QuestionHeader({
  index,
  total,
  remainingMs,
  fraction,
  low,
}: {
  index: number
  total: number
  remainingMs: number | null
  fraction: number
  low: boolean
}) {
  return (
    <div>
      <div className="flex items-end gap-5">
        <div className="min-w-0 flex-1 pb-1.5">
          <p className="board-label">
            Question <span className="text-ink">{index + 1}</span> of {total}
          </p>
          <Stops total={total} current={index} className="mt-2.5" />
        </div>
        <div className="text-right">
          <span className="sr-only">Seconds left</span>
          <Roll
            value={formatClock(remainingMs)}
            className={cx('led text-[56px] leading-none', low ? 'text-bad' : 'text-accent')}
          />
        </div>
      </div>
      <div className="mt-3 h-1 overflow-hidden bg-line" aria-hidden="true">
        <div
          className={cx('h-full transition-[width] duration-100 ease-linear', low ? 'bg-bad' : 'bg-accent')}
          style={{ width: `${Math.max(0, fraction * 100)}%` }}
        />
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
    <div className="flex flex-1 flex-col">
      <div>
        <p className="board-label">
          Question <span className="text-ink">{question.index + 1}</span> of {question.total}
        </p>
        <Stops total={question.total} current={question.index} className="mt-2.5" />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
        <p className="flex items-center gap-2 font-cond text-2xl font-semibold text-good">
          <Icon name="check" />
          Answer submitted
        </p>
        <p className="mt-10 board-label">Results in</p>
        <Roll value={formatClock(remainingMs)} className="led mt-3 text-[96px] text-accent" />
        <p className="mt-8 max-w-xs text-[15px] text-ink-muted">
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

  // The verdict is a local comparison. No extra query, and nothing about other
  // students.
  const verdict =
    pickedOptionId === null
      ? 'none'
      : payload.correctOptionIds.includes(pickedOptionId)
        ? 'correct'
        : 'incorrect'

  return (
    <div>
      {/* Verdict first. It is the one thing the student opened this screen to
          learn, and it should not be below a paragraph they have to read past. */}
      <Verdict verdict={verdict} />

      {/* Then the question. It was withheld while the question was open so that
          being in the room mattered; once closed, that reason is gone and a
          distribution over an unseen question is unreadable. */}
      <QuestionStatement textMd={payload.textMd} className="mt-5" />

      <Distribution payload={payload} pickedOptionId={pickedOptionId} studentId={studentId} />
    </div>
  )
}

function Verdict({ verdict }: { verdict: 'correct' | 'incorrect' | 'none' }) {
  const look = {
    correct: { icon: 'check', text: 'Correct', tone: 'border-good bg-good-wash text-good' },
    incorrect: { icon: 'cross', text: 'Incorrect', tone: 'border-bad bg-bad-wash text-bad' },
    none: { icon: 'info', text: 'No answer recorded', tone: 'border-line-strong text-ink-muted' },
  } as const
  const v = look[verdict]
  return (
    <div className={cx('rounded-card border-2 px-4 py-5 text-center', v.tone)}>
      <p
        className={cx(
          'flex items-center justify-center gap-2.5 font-cond font-bold uppercase leading-none tracking-[0.04em]',
          verdict === 'none' ? 'text-[22px]' : 'text-[32px]',
        )}
      >
        <Icon name={v.icon} className={verdict === 'none' ? 'text-[20px]' : 'text-[28px]'} />
        {v.text}
      </p>
      {verdict === 'none' && (
        <p className="mt-2 text-[14px] text-ink-muted">This one counts as unanswered.</p>
      )}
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
    <div className={cx('text-[17px] leading-snug', className)}>
      <p className="board-label mb-2">The question</p>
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
    <div className="mt-6">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <p className="board-label">How the room answered</p>
        <p className="text-[13px] text-ink-faint">
          {payload.answered} of {participants ?? '—'} answered
        </p>
      </div>
      <ul className="overflow-hidden rounded-card border border-line bg-surface">
        {rows.map((row, i) => {
          const count = payload.distribution[row.optionId] ?? 0
          const isCorrect = payload.correctOptionIds.includes(row.optionId)
          const isMine = row.optionId === pickedOptionId
          // The student's own wrong answer gets the same weight of treatment as
          // the right one, in red. Marking only the correct option left the
          // reader to work out by elimination which row was theirs, on the one
          // screen where that is the thing they came to find out.
          const isMyMistake = isMine && !isCorrect
          const cell: CellState = isCorrect ? 'correct' : isMyMistake ? 'wrong' : 'muted'

          return (
            <li
              key={row.optionId}
              className={cx(
                'border-t border-line px-3 py-3 first:border-t-0',
                isCorrect ? 'bg-good-wash' : isMyMistake ? 'bg-bad-wash' : undefined,
              )}
            >
              <div className="flex items-start gap-3">
                <LetterCell letter={OPTION_LETTERS[i] ?? '?'} state={cell} size="sm" />
                <span className="min-w-0 flex-1 text-[15px] leading-snug">
                  {row.textMd === null ? (
                    <span className="text-ink-faint">Option {OPTION_LETTERS[i]}</span>
                  ) : (
                    <MarkdownMath source={row.textMd} />
                  )}
                </span>
                {/* "your answer" rather than "you", because on a red row the
                    bare pronoun could be read as naming who got it right. */}
                {isCorrect && (
                  <span className="flex shrink-0 items-center gap-1 font-cond text-[13px] font-semibold uppercase tracking-[0.06em] text-good">
                    <Icon name="check" />
                    {isMine ? 'Your answer' : 'Correct'}
                  </span>
                )}
                {isMyMistake && (
                  <span className="flex shrink-0 items-center gap-1 font-cond text-[13px] font-semibold uppercase tracking-[0.06em] text-bad">
                    <Icon name="cross" />
                    Your answer
                  </span>
                )}
              </div>
              <div className="mt-2.5 flex items-center gap-3 pl-9">
                <span className="h-1.5 flex-1 overflow-hidden bg-line">
                  <span
                    className={cx(
                      'block h-full',
                      isCorrect ? 'bg-good' : isMyMistake ? 'bg-bad' : 'bg-ink-faint',
                    )}
                    style={{ width: `${(count / max) * 100}%` }}
                  />
                </span>
                {/* Fixed width for the same reason as the projector's tick:
                    an unreserved count makes a one-digit row's bar longer than a
                    two-digit row's, for no reason a reader could guess. */}
                <span className="led w-8 shrink-0 text-right text-[20px] text-ink-muted">
                  {count}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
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
      {own?.rank && <OwnRank own={own} />}

      <p className="board-label mb-3 mt-7">Top 10</p>
      <TopThree rows={top} />

      <p className="mt-6 text-[13px] leading-relaxed text-ink-faint">
        The live board is provisional — voids and dropped quizzes can move it. The published
        standing is the authoritative one.
      </p>
    </div>
  )
}

function OwnRank({ own }: { own: OwnStanding }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-card border border-accent/50 bg-accent-wash px-4 py-4">
      <div>
        <p className="board-label text-accent/80">Your place</p>
        <p className="mt-1 text-[15px] text-ink-muted">
          of {own.participants} ·{' '}
          <span className="text-ink">
            {own.correctCount}/{own.deliveredCount}
          </span>{' '}
          correct
        </p>
      </div>
      <Roll value={String(own.rank)} className="led text-[64px] text-accent" />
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
      {/* Fixed-width steps on a base rule that is exactly as wide as they
          are, so one finisher is one step and not a banner. */}
      <div className="flex justify-center">
        <div className="flex items-end gap-2 border-b-2 border-accent-dim">
          {podiumDisplayOrder(steps).map((step) => (
            <div key={step.rank} className="flex w-[6.5rem] min-w-0 flex-col items-center">
              <div className="mb-2 w-full text-center">
                {/* Names wrap rather than truncate. A step is a third of a phone
                    screen, and "Venkataraman ..." loses the surname — the exact
                    ambiguity full names were adopted to remove. A taller label
                    costs nothing here: the steps align on their bottoms.
                    Wrapping at spaces only; break-words would split the word. */}
                {step.entries.map((entry) => (
                  <p key={entry.displayName} className="font-cond text-[15px] font-semibold leading-tight">
                    {entry.displayName}
                  </p>
                ))}
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  {step.entries[0]!.correctCount}/{step.entries[0]!.deliveredCount}
                </p>
              </div>
              <div
                className={cx(
                  'flex w-full items-start justify-center rounded-t-[3px] border-2 border-b-0',
                  step.rank === 1 ? 'border-accent bg-accent' : 'border-accent-dim bg-accent-wash',
                )}
                style={{ height: `${podiumHeight(step.rank) * 4.5}rem` }}
              >
                <span
                  className={cx(
                    'led pt-2 text-[34px]',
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
    <ol>
      {rows.map((row, i) => (
        <li
          key={`${row.rank}-${row.displayName}-${i}`}
          className="flex items-center gap-4 border-t border-line py-2.5 text-[15px] first:border-t-0"
        >
          <span className="led w-7 shrink-0 text-right text-[20px] text-accent">{row.rank}</span>
          <span className="min-w-0 flex-1 truncate">{row.displayName}</span>
          {/* Points order the board; the score a student can actually check is
              how many they got right, out of how many were asked. */}
          <span className="shrink-0 font-semibold">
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
    <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
      <p className="font-cond text-2xl font-semibold">Quiz finished</p>
      {own?.rank ? (
        <>
          <p className="board-label mt-10">Your place</p>
          <p className="led mt-3 text-[112px] text-accent">{own.rank}</p>
          <p className="mt-2 text-[15px] text-ink-muted">of {own.participants}</p>
          {/* One number, not two. A points total next to a rank invited
              arithmetic that does not work — the marks are accuracy-based
              (§6.3), so points explain the ORDER and nothing else. */}
          <dl className="mt-8 flex items-baseline gap-3 border-t border-line pt-4">
            <dt className="board-label">Correct</dt>
            <dd className="font-cond text-2xl font-semibold">
              {own.correctCount}/{own.deliveredCount}
            </dd>
          </dl>
        </>
      ) : (
        <p className="mt-3 text-[15px] text-ink-muted">Your results will appear in your history.</p>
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
    <div role="status" className="flex flex-1 items-center justify-center pb-16">
      <span className="font-cond text-xl font-semibold uppercase tracking-[0.1em] text-ink-muted">
        {label}
      </span>
    </div>
  )
}

/** A state the student is waiting in, said as a sentence on the board. */
function BoardMessage({
  title,
  detail,
  lamp = false,
  icon,
  children,
}: {
  title: string
  detail: string
  lamp?: boolean
  icon?: 'pause'
  children?: React.ReactNode
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center pb-10 text-center">
      <p className="flex items-center gap-3 font-cond text-[34px] font-semibold leading-none">
        {lamp && <Lamp on className="h-3 w-3" />}
        {icon && <Icon name={icon} className="text-accent" />}
        {title}
      </p>
      <p className="mt-3 text-[17px] text-ink-muted">{detail}</p>
      {children}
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
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col">
      <header className="flex h-14 items-center justify-between gap-4 border-b border-line px-5">
        <span className="led shrink-0 text-[22px] text-accent">{courseCode}</span>
        <span className="min-w-0 truncate font-cond text-[17px] font-semibold">{quizTitle}</span>
      </header>
      <main className="flex flex-1 flex-col px-5 pb-6 pt-5">{children}</main>
    </div>
  )
}
