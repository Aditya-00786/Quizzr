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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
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
  saveAnswerDraft,
  submitAnswer,
  watchSession,
  type ActiveQuestion,
  type PublicSessionState,
} from '@data/student.ts'
import { getLeaderboardTop, getOwnStanding, type LeaderboardRow, type OwnStanding } from '@data/liveSession.ts'
import { Button, Notice, cx } from '../components/primitives.tsx'
import {
  ClockDisc,
  Icon,
  Lamp,
  Pedestal,
  Roll,
  Shape,
  Stops,
  TickBox,
} from '../components/board.tsx'
import { MarkdownMath, preloadMathFonts } from '../components/MarkdownMath.tsx'
import { formatClock, useCountdown, useServerClock } from '../hooks/useServerClock.ts'
import { useWide } from '../hooks/useWide.ts'
import { useFocusGuard } from '../hooks/useFocusGuard.ts'
import { focusRulesApply } from '@core/focusRules.ts'
import {
  AwayOverlay,
  FullscreenPrompt,
  LeaveNotice,
  OtherTab,
  PreQuizNote,
  SuspendedView,
} from './StudentFocus.tsx'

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

  // Each selection is kept on the server as it is made, so a choice still on
  // the phone when the question closes is submitted for the student — even if
  // the phone has gone to sleep by then. One request at a time per question:
  // a slow first request must not land after a second tap and overwrite it, so
  // a tap made while one is in flight is sent when that one returns.
  const draft = useRef<{ questionId: string; optionId: string; sending: boolean } | null>(null)
  const saveDraft = useCallback(
    (questionId: string, optionId: string) => {
      const current = draft.current
      if (current && current.questionId === questionId && current.sending) {
        current.optionId = optionId
        return
      }
      const entry = { questionId, optionId, sending: true }
      draft.current = entry
      const send = (option: string): void => {
        void saveAnswerDraft({ sessionId, questionId, optionId: option })
          // Best effort: the student can still press Submit, which is final.
          .catch(() => undefined)
          .then(() => {
            if (draft.current !== entry) return
            if (entry.optionId !== option) send(entry.optionId)
            else entry.sending = false
          })
      }
      send(optionId)
    },
    [sessionId],
  )

  const select = useCallback(
    (optionId: string) => {
      if (!question) return
      setAnswers((a) =>
        applyAnswerEvent(a, { kind: 'selected', questionId: question.questionId, optionId }),
      )
      saveDraft(question.questionId, optionId)
    },
    [question, saveDraft],
  )

  // At the reveal, a question with no accepted submission on this phone may
  // have had the student's selection submitted for them at the close — even
  // one made before a reload, which this phone no longer remembers. Ask once,
  // and hold the results screen until the answer is known, so it never flashes
  // "No answer recorded" first.
  const revealedQuestionId =
    session?.state === 'SHOWING_STATS'
      ? ((session.revealPayload as { questionId?: string } | null)?.questionId ?? null)
      : null
  const needsRevealCheck =
    revealedQuestionId !== null && !(revealedQuestionId in answers.accepted)
  const revealChecked = useRef(new Set<string>())
  const [checkingReveal, setCheckingReveal] = useState(false)
  useEffect(() => {
    if (!needsRevealCheck || !revealedQuestionId) return
    if (revealChecked.current.has(revealedQuestionId)) return
    revealChecked.current.add(revealedQuestionId)
    setCheckingReveal(true)
    void getMyAnswers(sessionId)
      .then((rows) => {
        const mine = rows.find((r) => r.questionId === revealedQuestionId)
        if (!mine) return
        setAnswers((a) =>
          // Said to be submitted for them only when this phone saw them choose
          // it; otherwise it is simply their answer, from before a reload or
          // from another device.
          mine.questionId in a.selected
            ? applyAnswerEvent(a, {
                kind: 'autoSubmitted',
                questionId: mine.questionId,
                optionId: mine.optionId,
              })
            : applyAnswerEvent(a, {
                kind: 'hydrated',
                answers: [{ questionId: mine.questionId, optionId: mine.optionId }],
              }),
        )
      })
      .catch(() => undefined)
      .finally(() => setCheckingReveal(false))
  }, [needsRevealCheck, revealedQuestionId, sessionId])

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

  // The focus rules: leaving the quiz once it has started can suspend the
  // student (useFocusGuard, and the server's report_focus).
  const guard = useFocusGuard(sessionId, session?.state ?? null)

  const frame = {
    courseCode,
    quizTitle,
    banner: guard.notice ? <LeaveNotice text={guard.notice} onDismiss={guard.dismissNotice} /> : null,
  }
  const wide = useWide()

  if (!session) return <Frame {...frame}><Loading label="Connecting" /></Frame>

  const rules = guard.status
  const over = session.state === 'ENDED' || session.state === 'ABANDONED'
  const ruled = !over && rules !== null && rules.enforced && focusRulesApply(session.state)

  // Before anything else the quiz shows, what the rules ask of this student.
  if (!over) {
    if (guard.displaced) {
      return (
        <Frame {...frame}>
          <OtherTab onUseThisTab={guard.takeOverTab} />
        </Frame>
      )
    }
    if (ruled && rules.suspended) {
      return (
        <Frame {...frame}>
          <SuspendedView reason={rules.reason} awayLimitMs={rules.awayLimitMs} maxLeaves={rules.maxLeaves} />
        </Frame>
      )
    }
    const note = (variant: 'before' | 'started' | 'reinstated') => (
      <Frame {...frame}>
        <PreQuizNote
          variant={variant}
          enforced={rules?.enforced ?? false}
          fullscreenSupported={guard.fullscreenSupported}
          note={rules?.note ?? null}
          onReady={guard.enter}
        />
      </Frame>
    )
    if (session.state === 'LOBBY' && !guard.ready) {
      if (!guard.checked) return <Frame {...frame}><Loading label="Connecting" /></Frame>
      return note('before')
    }
    if (ruled && guard.reinstated) return note('reinstated')
    if (ruled && !guard.ready) return note('started')
  }

  const away =
    guard.awaySince !== null && rules !== null ? (
      <AwayOverlay
        awaySince={guard.awaySince}
        awayLimitMs={rules.awayLimitMs}
        fullscreenSupported={guard.fullscreenSupported}
        inFullscreen={guard.inFullscreen}
        onReturn={guard.enter}
      />
    ) : null

  return (
    <>
      {screen()}
      {away}
    </>
  )

  // The screen for where the quiz has got to.
  function screen() {
    if (!session) return null
    switch (session.state) {
      case 'LOBBY':
        return (
          <Frame {...frame}>
            {/* Waiting is the one screen with time to look at: the composition
                gets its shapes back, settled at the bottom edge. */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[150px] overflow-hidden lg:h-[300px]">
              <Shape kind="square" colour="blue" size={wide ? 300 : 150} className="absolute bottom-0 left-0" />
              <Shape kind="triangle" colour="yellow" size={wide ? 300 : 150} className="absolute bottom-0 left-[150px] lg:left-[300px]" style={{ height: wide ? 150 : 75 }} />
              <Shape kind="circle" colour="red" size={wide ? 420 : 180} className="absolute -bottom-[90px] -right-[40px] lg:-bottom-[210px] lg:-right-[80px]" />
            </div>
            <BoardMessage lamp title="You're in" detail="Waiting for the instructor to start.">
              <p className="mt-10 border-t-[3px] border-ink pt-5 text-[16px] text-ink-muted lg:mt-14 lg:pt-6 lg:text-[20px]">
                You'll appear on the board as{' '}
                <strong className="font-bold text-ink">{displayName}</strong>.
              </p>
              {rules?.enforced && !guard.inFullscreen && <FullscreenPrompt onReturn={guard.enter} />}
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
        if (checkingReveal || (needsRevealCheck && !revealChecked.current.has(revealedQuestionId!))) {
          return <Frame {...frame}><Loading label="Waiting for results" /></Frame>
        }
        return (
          <Frame {...frame}>
            <RevealView
              session={session}
              pickedOptionId={pickedOptionIdFor(session, answers.accepted)}
              autoSubmitted={
                revealedQuestionId !== null && revealedQuestionId in answers.autoSubmitted
              }
              studentId={studentId}
            />
          </Frame>
        )

      case 'TRANSITION_COUNTDOWN':
        return (
          <Frame {...frame}>
            <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
              <ClockDisc seconds={formatClock(transition.remainingMs)} size={wide ? 360 : 220} />
              <p className="mt-6 text-[15px] font-bold uppercase tracking-[0.16em] lg:mt-8 lg:text-[18px]">Until the next question</p>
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

  const wide = useWide()
  const total = question.timeLimitMs
  const fraction = remainingMs !== null && total > 0 ? remainingMs / total : 1
  const low = fraction < 0.25

  return (
    // On a laptop: where you are and the time on the left, the choice on the right.
    <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,5fr),minmax(0,7fr)] lg:items-start lg:gap-20 lg:pt-6">
      <div>
        <QuestionHeader
          index={question.index}
          total={question.total}
          remainingMs={remainingMs}
          fraction={fraction}
          low={low}
        />

        {/* No question text: it is on the projector. Said plainly, because a
            phone showing only four options with no explanation looks broken. */}
        <p className="mt-6 flex items-center gap-2 text-[15px] text-ink-muted lg:mt-10 lg:text-[18px]">
          <Icon name="projector" className="text-lg" />
          The question is on the screen at the front.
        </p>
      </div>

      <div className="flex flex-1 flex-col">

        {/* Rows ruled in heavy black, not four floating tiles. Choosing ticks the
            row's box and inverts the row to black. Every row has the same plain
            box: the options are shuffled per student, so a letter, shape or
            colour would name a different answer on every phone (see TickBox). */}
        <ul className="-mx-3.5 mt-4 border-b-[3px] border-ink">
          {options.map((option) => {
            const isChosen = selectedOptionId === option.optionId
            return (
              <li key={option.optionId} className="border-t-[3px] border-ink">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onSelect(option.optionId)}
                  aria-pressed={isChosen}
                  className={cx(
                    'flex min-h-[68px] w-full items-center gap-4 px-3.5 py-3 text-left text-[19px] font-medium leading-snug transition-colors duration-200 ease-out lg:min-h-[96px] lg:gap-6 lg:px-5 lg:text-[26px]',
                    isChosen
                      ? 'bg-ink text-paper'
                      : locked
                        ? 'opacity-50'
                        : 'active:bg-surface-raised',
                  )}
                >
                  <TickBox chosen={isChosen} size={wide ? 'lg' : 'md'} />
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
        <div className="sticky bottom-0 -mx-6 -mb-6 mt-auto bg-paper px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-6 lg:static lg:mx-0 lg:mb-0 lg:mt-8 lg:px-0 lg:pb-0 lg:pt-0">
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

          <p className="mt-2.5 min-h-5 text-center text-[14px] lg:mt-4 lg:text-[16px]" aria-live="polite">
            {refusedReason ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-bad">
                <Icon name="cross" />
                {explainSubmitError(refusedReason)}
              </span>
            ) : selectedOptionId && !locked ? (
              <span className="text-ink-muted">
                You can change it until you submit. If time runs out first, it is submitted for you.
              </span>
            ) : (
              <span className="text-ink-muted">Choose an answer, then submit.</span>
            )}
          </p>
        </div>
      </div>
    </div>
  )
}

/**
 * Where the student is, and how long they have: the question number shouted on
 * the left with its row of squares, the clock disc on the right draining as the
 * time runs.
 */
function QuestionHeader({
  index,
  total,
  remainingMs,
  fraction,
}: {
  index: number
  total: number
  remainingMs: number | null
  fraction: number
  low: boolean
}) {
  const wide = useWide()
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 pt-1.5">
        <p className="display text-[96px] lg:text-[144px]">
          <span className="sr-only">Question </span>Q{index + 1}
          <span className="sr-only"> of {total}</span>
        </p>
        <Stops total={total} current={index} size={wide ? 'lg' : 'md'} className="mt-3 lg:mt-5" />
      </div>
      <span className="sr-only">Seconds left</span>
      <ClockDisc seconds={formatClock(remainingMs)} fraction={fraction} size={wide ? 200 : 128} />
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
  const wide = useWide()
  return (
    <div className="flex flex-1 flex-col">
      <div>
        <p className="text-[12px] font-bold uppercase tracking-[0.16em] lg:text-[14px]">
          Question {question.index + 1} of {question.total}
        </p>
        <Stops total={question.total} current={question.index} size={wide ? 'lg' : 'md'} className="mt-3" />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center">
        <p className="flex items-center gap-3 text-[34px] font-black uppercase leading-none text-good lg:text-[64px]">
          <Icon name="check" />
          Submitted
        </p>
        <ClockDisc
          seconds={formatClock(remainingMs)}
          fraction={
            remainingMs !== null && question.timeLimitMs > 0 ? remainingMs / question.timeLimitMs : null
          }
          size={wide ? 320 : 200}
          className="mt-12"
        />
        <p className="mt-4 text-[15px] font-bold uppercase tracking-[0.16em] lg:mt-6 lg:text-[18px]">Until the results</p>
        <p className="mt-8 max-w-xs text-[16px] text-ink-muted lg:max-w-md lg:text-[18px]">
          Waiting for the rest of the room. {wide ? 'You can look up.' : 'You can put your phone down.'}
        </p>
      </div>
    </div>
  )
}

function RevealView({
  session,
  pickedOptionId,
  autoSubmitted,
  studentId,
}: {
  session: PublicSessionState
  pickedOptionId: string | null
  /** The student chose but did not press Submit; it went in at the close. */
  autoSubmitted: boolean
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
        /** Absent on payloads written before explanations were carried. */
        explanationMd?: string | null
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
      {autoSubmitted && (
        <p className="mt-4 flex items-center gap-2 text-[15px] text-ink-muted lg:mt-6 lg:text-[18px]">
          <Icon name="info" className="shrink-0" />
          Time ran out before you pressed Submit, so your choice was submitted for you.
        </p>
      )}

      {/* Then the question. It was withheld while the question was open so that
          being in the room mattered; once closed, that reason is gone and a
          distribution over an unseen question is unreadable. On a laptop the
          question and the room sit side by side under the verdict. */}
      <div className="lg:mt-12 lg:grid lg:grid-cols-2 lg:grid-rows-[auto,1fr] lg:items-start lg:gap-x-16">
        <QuestionStatement textMd={payload.textMd} className="mt-5 lg:mt-0" />
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <Distribution payload={payload} pickedOptionId={pickedOptionId} studentId={studentId} />
        </div>
        {/* Why the answer is right, the same words the room is seeing on the
            projector. After the room's answers on a phone, so it follows the
            correct one it explains; under the question on a laptop. It arrives
            with the reveal and not before: the payload is written only once the
            question has closed. */}
        {payload.explanationMd && (
          <Explanation textMd={payload.explanationMd} className="mt-8 lg:col-start-1 lg:row-start-2" />
        )}
      </div>
    </div>
  )
}

function Explanation({ textMd, className = '' }: { textMd: string; className?: string }) {
  return (
    <div className={cx('border-l-[6px] border-shape-yellow pl-4 lg:pl-6', className)}>
      <p className="text-[12px] font-bold uppercase tracking-[0.16em] lg:text-[13px]">Explanation</p>
      <div className="mt-1.5 text-[16px] leading-relaxed lg:text-[18px]">
        <MarkdownMath source={textMd} block />
      </div>
    </div>
  )
}

function Verdict({ verdict }: { verdict: 'correct' | 'incorrect' | 'none' }) {
  // A full-bleed block across the top of the screen, the verdict shouted in it.
  // Blue for right, red for wrong; the icon and the word say it either way.
  if (verdict === 'none') {
    return (
      <div className="border-[3px] border-ink px-4 py-5 lg:px-8 lg:py-8">
        <p className="flex items-center gap-2.5 text-[24px] font-black uppercase leading-none lg:text-[44px]">
          <Icon name="info" />
          No answer recorded
        </p>
        <p className="mt-2 text-[15px] text-ink-muted">This one counts as unanswered.</p>
      </div>
    )
  }
  const right = verdict === 'correct'
  const wide = useWide()
  return (
    <div
      className={cx(
        'relative -mx-6 -mt-5 overflow-hidden px-6 pb-7 pt-12 text-paper lg:-mx-16 lg:px-16 lg:pb-12 lg:pt-16',
        right ? 'bg-good-fill' : 'bg-accent',
      )}
    >
      <Shape kind="circle" colour="ink" size={wide ? 360 : 160} className="absolute -right-10 top-10 lg:-right-16 lg:-top-24" />
      {/* Fluid: the word has to fit a 320px phone as well as a 430px one. */}
      <p className="relative flex items-center gap-[0.25em] text-[clamp(32px,11vw,46px)] font-black uppercase leading-[0.9] tracking-[-0.02em] lg:text-[120px]">
        <Icon name={right ? 'check' : 'cross'} className="text-[0.75em]" />
        {right ? 'Correct' : 'Incorrect'}
      </p>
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
    <div className={cx('text-[17px] font-medium leading-snug lg:text-[28px] lg:font-bold lg:leading-tight', className)}>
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
    // before the change still have to render, without their option text.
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
    <div className="mt-6 lg:mt-0">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <p className="text-[12px] font-bold uppercase tracking-[0.16em]">How the room answered</p>
        <p className="text-[12px] font-bold uppercase tracking-[0.16em] text-ink-muted">
          {payload.answered} of {participants ?? '—'}
        </p>
      </div>
      <ul className="border-b-[3px] border-ink">
        {rows.map((row) => {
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
              // The rows that matter to this student — the right answer and
              // their own — are ruled in heavy black; the rest in hairline.
              className={cx(
                'py-3',
                isCorrect || isMyMistake ? 'border-t-[3px] border-ink' : 'border-t-[1.5px] border-line',
              )}
            >
              {/* No marker: the text is what reads the same here and on the
                  projector. The words say which row is right and which is theirs. */}
              <div className="flex items-center gap-3.5">
                <span
                  className={cx(
                    'min-w-0 flex-1 text-[17px] leading-snug lg:text-[20px]',
                    isCorrect || isMyMistake ? 'font-bold' : 'text-ink-muted',
                  )}
                >
                  {row.textMd === null ? (
                    <span className="text-ink-faint">Option text not recorded</span>
                  ) : (
                    <MarkdownMath source={row.textMd} />
                  )}
                </span>
                {/* "your answer" rather than "you", because on a red row the
                    bare pronoun could be read as naming who got it right. */}
                {isCorrect && (
                  <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-ink">
                    <Icon name="check" />
                    {isMine ? 'Your answer' : 'Correct'}
                  </span>
                )}
                {isMyMistake && (
                  <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-bad">
                    <Icon name="cross" />
                    Your answer
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-center gap-3">
                {/* Ink bars, the right answer's in Bauhaus Blue, as on the
                    projector: colour marks right, never which option is which. */}
                <span className="h-2.5 flex-1 overflow-hidden bg-line">
                  <span
                    className={cx('block h-full', isCorrect ? 'bg-action' : 'bg-ink')}
                    style={{ width: `${(count / max) * 100}%` }}
                  />
                </span>
                {/* Fixed width for the same reason as the projector's tick:
                    an unreserved count makes a one-digit row's bar longer than a
                    two-digit row's, for no reason a reader could guess. */}
                <span className="led w-8 shrink-0 text-right text-[20px] lg:w-10 lg:text-[26px]">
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

      <h2 className="mb-5 mt-8 text-[28px] font-black uppercase leading-none lg:mb-10 lg:mt-12 lg:text-[44px]">Top 10</h2>
      <TopThree rows={top} />

      <p className="mt-6 text-[13px] leading-relaxed text-ink-muted lg:mt-10 lg:text-[15px]">
        The live board is provisional — voids and dropped quizzes can move it. The published
        standing is the authoritative one.
      </p>
    </div>
  )
}

function OwnRank({ own }: { own: OwnStanding }) {
  return (
    <div className="-mx-6 -mt-5 flex items-center justify-between gap-4 bg-ink px-6 py-6 text-paper lg:-mx-16 lg:px-16 lg:py-8">
      <div>
        <p className="text-[12px] font-bold uppercase tracking-[0.16em] lg:text-[14px]">Your place</p>
        <p className="mt-1.5 text-[16px] text-paper/80 lg:text-[22px]">
          of {own.participants} ·{' '}
          <span className="font-bold text-paper">
            {own.correctCount}/{own.deliveredCount}
          </span>{' '}
          correct
        </p>
      </div>
      <Roll value={String(own.rank)} className="led text-[72px] text-shape-yellow lg:text-[128px]" />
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
    // On a laptop the pedestal and the places after it stand side by side.
    <div className="[--step:7.5rem] lg:grid lg:grid-cols-[auto,minmax(0,1fr)] lg:items-end lg:gap-16 lg:[--step:15rem]">
      {/* The same pedestal as the projector: first red, second blue, third
          yellow, standing on one black base rule. */}
      <div className="flex justify-center">
        <div className="flex items-end gap-2 border-b-[6px] border-ink lg:gap-4 lg:border-b-[8px]">
          {podiumDisplayOrder(steps).map((step) => (
            <div key={step.rank} className="flex w-[6.5rem] min-w-0 flex-col items-center lg:w-[13rem]">
              <div className="mb-2.5 w-full text-center lg:mb-4">
                {/* Names wrap rather than truncate. A step is a third of a phone
                    screen, and "Venkataraman ..." loses the surname — the exact
                    ambiguity full names were adopted to remove. Wrapping at
                    spaces only; break-words would split the word. */}
                {step.entries.map((entry) => (
                  <p key={entry.displayName} className="text-[15px] font-bold leading-tight lg:text-[22px]">
                    {entry.displayName}
                  </p>
                ))}
                <p className="mt-0.5 text-[13px] font-bold tracking-[0.08em] text-ink-muted lg:text-[16px]">
                  {step.entries[0]!.correctCount}/{step.entries[0]!.deliveredCount}
                </p>
              </div>
              <Pedestal
                rank={step.rank}
                height={`calc(var(--step) * ${podiumHeight(step.rank)})`}
                numeralClassName="pt-2 text-[40px] leading-none lg:pt-4 lg:text-[84px]"
              />
            </div>
          ))}
        </div>
      </div>

      {rest.length > 0 && (
        <div className="mt-5 lg:mt-0">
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
          className="flex items-center gap-4 border-t-2 border-ink py-2.5 text-[16px] last:border-b-2 lg:py-4 lg:text-[20px]"
        >
          <span className="led w-7 shrink-0 text-right text-[20px] lg:w-10 lg:text-[28px]">{row.rank}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{row.displayName}</span>
          {/* Points order the board; the score a student can actually check is
              how many they got right, out of how many were asked. */}
          <span className="shrink-0 font-black">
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
      <p className="display text-[56px] lg:text-[112px]">Quiz finished</p>
      {own?.suspended ? (
        // Suspended to the end: no place and no score, said plainly, with the
        // way it can still change.
        <div className="mt-10 max-w-md border-t-[3px] border-ink pt-5 lg:mt-14 lg:max-w-xl lg:pt-6">
          <p className="text-[19px] font-semibold leading-snug lg:text-[26px]">
            You were suspended, so this quiz does not count for you.
          </p>
          <p className="mt-3 text-[16px] leading-relaxed text-ink-muted lg:text-[20px]">
            If your instructor reinstates you, it will count, with the answers you gave before the
            suspension.
          </p>
        </div>
      ) : own?.rank ? (
        <>
          <p className="mt-12 text-[13px] font-bold uppercase tracking-[0.16em] lg:text-[15px]">Your place</p>
          <span className="mt-4 flex h-[180px] w-[180px] items-center justify-center rounded-full bg-shape-red lg:h-[280px] lg:w-[280px]">
            <span className="led text-[96px] text-paper lg:text-[144px]">{own.rank}</span>
          </span>
          <p className="mt-3 text-[16px] text-ink-muted lg:text-[20px]">of {own.participants}</p>
          {/* One number, not two. A points total next to a rank invited
              arithmetic that does not work — the marks are accuracy-based
              (§6.3), so points explain the ORDER and nothing else. */}
          <dl className="mt-8 flex items-baseline gap-3 border-t-[3px] border-ink pt-4">
            <dt className="text-[12px] font-bold uppercase tracking-[0.16em] lg:text-[14px]">Correct</dt>
            <dd className="led text-[32px] lg:text-[44px]">
              {own.correctCount}/{own.deliveredCount}
            </dd>
          </dl>
        </>
      ) : (
        <p className="mt-4 text-[16px] text-ink-muted">Your results will appear in your history.</p>
      )}
      <Link
        to="/me"
        className="mt-10 inline-flex items-center gap-1.5 text-[15px] font-bold uppercase tracking-[0.14em] underline decoration-2 underline-offset-4 hover:text-ink-muted lg:text-[17px]"
      >
        Your courses and results
        <Icon name="arrowRight" />
      </Link>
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
    case 'ERR_SUSPENDED':
      return 'Your quiz is suspended. Ask your instructor to reinstate you.'
    default:
      return 'Your answer was not accepted — try again.'
  }
}

function Loading({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-4 pb-16">
      <span aria-hidden="true" className="flex items-end gap-2.5">
        <span className="h-5 w-5 rounded-full border-[3px] border-shape-red animate-[shape-fill-red_1.2s_ease-out_infinite]" />
        <span className="h-5 w-5 border-[3px] border-shape-blue animate-[shape-fill-blue_1.2s_ease-out_infinite]" />
        <svg viewBox="0 0 20 20" className="h-5 w-5 animate-[shape-fill-yellow-svg_1.2s_ease-out_infinite]"><path d="M10 1.5L18.5 18.5H1.5z" fill="currentColor" stroke="#f2b91d" strokeWidth={2.5} /></svg>
      </span>
      <span className="text-[15px] font-bold uppercase tracking-[0.16em] text-ink-muted">{label}</span>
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
      <p className="display flex items-center gap-3 text-[52px] lg:gap-5 lg:text-[112px]">
        {lamp && <Lamp on className="!h-5 !w-5 lg:!h-9 lg:!w-9" />}
        {icon && <Icon name={icon} className="text-accent" />}
        {title}
      </p>
      <p className="mt-4 text-[17px] text-ink-muted lg:mt-6 lg:text-[24px]">{detail}</p>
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
  banner = null,
  children,
}: {
  courseCode: string
  quizTitle: string
  /** A passing message across the top, under the header. */
  banner?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="relative mx-auto flex min-h-[100dvh] max-w-md flex-col overflow-x-hidden lg:max-w-none">
      <header className="flex h-14 items-center gap-3 px-6 text-[12px] font-bold uppercase tracking-[0.16em] lg:h-20 lg:px-16 lg:text-[14px]">
        <span className="shrink-0">{courseCode}</span>
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate text-ink-muted">{quizTitle}</span>
      </header>
      {banner}
      <main className="flex flex-1 flex-col px-6 pb-6 pt-5 lg:px-16 lg:pb-12">{children}</main>
    </div>
  )
}
