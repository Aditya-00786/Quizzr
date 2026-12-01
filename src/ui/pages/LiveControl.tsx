/**
 * The live control panel (PRD §9.4).
 *
 * Current question, answered n/N, countdown, pending access request badge, and:
 * Start · Force close · Reveal · Next · Pause · Skip · Void · End.
 *
 * Entry lock sits apart from those. It is not a transition — a session can be
 * locked in any state and locking must not disturb which question is open — so
 * it is a toggle in the header rather than another action in the row.
 *
 * Every button sends the state it believes it is in, so a double-click gets
 * ERR_STALE_STATE rather than skipping a question (§4.3). Skip, Void and End
 * require confirmation because each is destructive of something a student cares
 * about.
 */

import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  advanceSession,
  getLiveSession,
  getProgress,
  getSessionSuspensions,
  listParticipants,
  listSessionQuestions,
  reinstateStudent,
  setEntryLock,
  watchSessionRow,
} from '@data/liveSession.ts'
import { supabase } from '@data/client.ts'
import { myCapabilities } from '@data/courses.ts'
import type { SessionState, TransitionAction } from '@core/types.ts'
import { focusRulesApply, suspendReasonLabel } from '@core/focusRules.ts'
import { Badge, Button, Card, Notice, Table } from '../components/primitives.tsx'
import { MarkdownMath } from '../components/MarkdownMath.tsx'
import { VoidQuestion } from '../components/VoidQuestion.tsx'
import { VoidNotices } from '../components/VoidNotices.tsx'
import { DeleteWithImpact } from '../components/DeleteWithImpact.tsx'
import { AdminShell, NoCapability } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { formatClock, useCountdown, useServerClock } from '../hooks/useServerClock.ts'
import { ClockDisc, Icon, Lamp, Roll, Stops } from '../components/board.tsx'
import { describeError } from '../errors.ts'

// Was a constant here. It is a quiz setting now, so two quizzes in the same
// course can pace differently; this only remains as the fallback for a session
// whose quiz row has not loaded yet.
const TRANSITION_FALLBACK_MS = 5000

export function LiveControl() {
  const { sessionId = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { clock } = useServerClock()
  const [confirming, setConfirming] = useState<TransitionAction | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)

  const session = useQuery({
    queryKey: ['live-session', sessionId],
    queryFn: () => getLiveSession(sessionId),
  })

  // Without this, anyone who knows a session URL gets a control panel shell:
  // every button is refused by the database, but the screen implies otherwise.
  // The route guard only checks that you are signed in, not what you may do.
  // Narrowed into a local first: the query is disabled until it is known, and
  // a non-null assertion on an optional chain is exactly the kind of "it cannot
  // be undefined here" that stops being true after the next edit.
  const capabilityCourseId = session.data?.courseId ?? null
  const capabilities = useQuery({
    queryKey: ['capabilities', capabilityCourseId],
    enabled: capabilityCourseId !== null,
    queryFn: () => myCapabilities(capabilityCourseId as string),
  })

  const questions = useQuery({
    queryKey: ['session-questions', sessionId],
    queryFn: () => listSessionQuestions(sessionId),
  })

  const progress = useQuery({
    queryKey: ['progress', sessionId],
    queryFn: () => getProgress(sessionId),
    // Progress is written by a debounced trigger at 1 Hz, so polling matches it.
    refetchInterval: 1000,
  })

  const participants = useQuery({
    queryKey: ['participants', sessionId],
    queryFn: () => listParticipants(sessionId),
    refetchInterval: session.data?.state === 'LOBBY' ? 2000 : false,
  })

  const pending = useQuery({
    queryKey: ['pending-count', session.data?.courseId],
    enabled: Boolean(session.data?.courseId),
    refetchInterval: 5000,
    queryFn: async () => {
      const { count } = await supabase
        .from('access_requests')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', session.data!.courseId)
        .eq('status', 'pending')
      return count ?? 0
    },
  })

  // One subscription to one row — the same one every phone in the room watches.
  useEffect(() => {
    if (!sessionId) return
    return watchSessionRow(sessionId, () => {
      void queryClient.invalidateQueries({ queryKey: ['live-session', sessionId] })
      void queryClient.invalidateQueries({ queryKey: ['session-questions', sessionId] })
    })
  }, [sessionId, queryClient])

  const advance = useMutation({
    mutationFn: (action: TransitionAction) =>
      advanceSession({
        sessionId,
        expectedFromState: session.data!.state,
        action,
        transitionCountdownMs: session.data?.transitionMs ?? TRANSITION_FALLBACK_MS,
      }),
    onSuccess: (result) => {
      setConfirming(null)
      setLastError(result.ok ? null : explainTransitionError(result.error))
      void queryClient.invalidateQueries({ queryKey: ['live-session', sessionId] })
      void queryClient.invalidateQueries({ queryKey: ['participants', sessionId] })
    },
    onError: (e: unknown) => setLastError(describeError(e)),
  })

  const entryLock = useMutation({
    mutationFn: (locked: boolean) => setEntryLock(sessionId, locked),
    onSuccess: () => {
      setLastError(null)
      void queryClient.invalidateQueries({ queryKey: ['live-session', sessionId] })
    },
    onError: (e: unknown) => setLastError(describeError(e)),
  })

  const live = session.data
  const { remainingMs } = useCountdown(live?.deadlineAt ?? null, clock)
  const countdown = useCountdown(live?.nextQuestionStartAt ?? null, clock)

  // The runner's dashboard PROPOSES auto-close; the watchdog guarantees it
  // independently (§4.3). Both send the same expectedFromState, so whichever
  // arrives second gets ERR_STALE_STATE and no question is skipped.
  useEffect(() => {
    if (!live || live.state !== 'QUESTION_ACTIVE' || remainingMs === null) return
    if (remainingMs > 0) return
    if (advance.isPending) return
    advance.mutate('DEADLINE_REACHED')
  }, [live?.state, remainingMs])

  // TRANSITION_COUNTDOWN is a timed state: when it elapses, the next question
  // opens without anyone touching a button.
  useEffect(() => {
    if (!live || live.state !== 'TRANSITION_COUNTDOWN') return
    if (countdown.remainingMs === null || countdown.remainingMs > 0) return
    if (advance.isPending) return
    advance.mutate('COUNTDOWN_ELAPSED')
  }, [live?.state, countdown.remainingMs])

  if (session.isLoading || questions.isLoading || !live || capabilities.isLoading) {
    return (
      <AdminShell>
        <LoadingScreen />
      </AdminShell>
    )
  }

  if (!capabilities.data?.includes('run_sessions')) {
    return (
      <AdminShell>
        <NoCapability capability="run_sessions" />
      </AdminShell>
    )
  }

  const questionList = questions.data ?? []
  const current = live.currentIndex !== null ? questionList[live.currentIndex] : undefined
  const isLast = live.currentIndex !== null && live.currentIndex >= questionList.length - 1

  return (
    <AdminShell>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to={`/admin/courses/${live.courseId}/quizzes`}
            className="inline-flex items-center gap-1.5 text-[14px] text-ink-muted hover:text-ink"
          >
            <Icon name="arrowLeft" />
            {live.quizTitle}
          </Link>
          <h1 className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="display text-[44px] sm:text-[56px]">{live.sectionName}</span>
            <StateBadge state={live.state} />
          </h1>
          <p className="mt-3 flex items-baseline gap-3">
            <span className="board-label">Join code</span>
            <span className="led text-[24px] tracking-[0.08em]">{live.joinCode}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(pending.data ?? 0) > 0 && (
            <Link
              to={`/admin/courses/${live.courseId}/requests`}
              className="flex h-11 items-center gap-2 bg-warn-fill px-3.5 text-[13px] font-bold uppercase tracking-[0.12em] text-ink hover:bg-warn-wash"
            >
              <Badge tone="neutral" className="tabular">
                {pending.data}
              </Badge>
              access {pending.data === 1 ? 'request' : 'requests'}
            </Link>
          )}
          <Link
            to={`/admin/sessions/${sessionId}/results`}
            className="inline-flex h-11 items-center border-[3px] border-ink px-5 text-[13px] font-bold uppercase tracking-[0.14em] hover:bg-ink hover:text-paper"
          >
            Results
          </Link>
          {/* No capability check here: the whole panel already returns
              NoCapability without run_sessions. */}
          <Button
            {...(live.entryLocked ? ({ variant: 'primary' } as const) : {})}
            busy={entryLock.isPending}
            onClick={() => entryLock.mutate(!live.entryLocked)}
            title={
              live.entryLocked
                ? 'New students cannot join. Anyone who already joined can still reconnect.'
                : 'Close the session to students who have not joined yet'
            }
          >
            <Icon name={live.entryLocked ? 'lock' : 'unlock'} />
            {live.entryLocked ? 'Entry locked' : 'Lock entry'}
          </Button>
          <Button
            onClick={() =>
              window.open(`/project/${sessionId}`, 'quizzr-projector', 'width=1920,height=1080')
            }
          >
            <Icon name="projector" />
            Open projector
          </Button>
        </div>
      </div>

      {capabilities.data?.includes('manage_course') && <VoidNotices courseId={live.courseId} />}

      {live.entryLocked && (
        <Notice tone="warn" title="Entry is locked" className="mb-4">
          Students who have not joined yet are turned away. Anyone already in can still
          reconnect if their phone drops — locking does not lock them out.
        </Notice>
      )}

      {lastError && (
        <Notice tone="warn" title="That action did not apply" className="mb-4">
          {lastError}
        </Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-[2fr,1fr]">
        <div className="space-y-4">
          <section className="border-t-[8px] border-ink">
            <div className="py-5">
              {live.state === 'LOBBY' && (
                <div>
                  <p className="text-[15px] text-ink-muted">
                    Waiting to start. Students are joining with the code above.
                  </p>
                  <p className="mt-5 flex items-baseline gap-3">
                    <Roll
                      value={String(participants.data?.length ?? 0)}
                      className="led text-[64px]"
                    />
                    <span className="text-xl font-bold uppercase tracking-[0.04em]">joined</span>
                  </p>
                  <Stops total={questionList.length} current={null} className="mt-6 max-w-md" />
                </div>
              )}

              {current && live.state !== 'LOBBY' && (
                <div>
                  <div className="flex items-center justify-between gap-6">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold uppercase tracking-[0.16em]">
                        Question {(live.currentIndex ?? 0) + 1} of {questionList.length}
                      </p>
                      <Stops total={questionList.length} current={live.currentIndex} className="mt-3" />
                    </div>
                    {live.state === 'QUESTION_ACTIVE' && (
                      <ClockDisc seconds={formatClock(remainingMs)} size={110} label={null} />
                    )}
                    {live.state === 'TRANSITION_COUNTDOWN' && (
                      <p className="flex items-center gap-3 text-[13px] font-bold uppercase tracking-[0.16em]">
                        Next in
                        <ClockDisc seconds={formatClock(countdown.remainingMs)} size={80} label={null} tone="ink" />
                      </p>
                    )}
                  </div>

                  <div className="mt-5 text-[20px] font-bold leading-snug">
                    <MarkdownMath source={current.snapshot.textMd} block />
                  </div>

                  <ul className="mt-4 border-b-[1.5px] border-line">
                    {current.snapshot.options.map((option) => {
                      const isCorrect =
                        live.revealPayload?.correctOptionIds.includes(option.optionId) ?? false
                      const count = live.revealPayload?.distribution[option.optionId] ?? 0
                      const total = live.revealPayload?.answered ?? 0
                      const share = total > 0 ? Math.round((count / total) * 100) : 0

                      return (
                        <li
                          key={option.optionId}
                          className={[
                            'flex items-center gap-3.5 py-2.5 text-[17px]',
                            live.revealPayload && isCorrect ? 'border-t-[3px] border-ink font-bold' : 'border-t-[1.5px] border-line',
                          ].join(' ')}
                        >
                          {/* No letters, here or anywhere a student looks:
                              each phone shuffles the options, so a letter would
                              teach the instructor to name an answer no one else
                              sees under that letter. The text is the reference. */}
                          <span className="min-w-0 flex-1">
                            <MarkdownMath source={option.textMd} />
                          </span>
                          {/* The distribution appears only after the question
                              closes — never while it is open (§4.1). */}
                          {live.revealPayload && (
                            <span className="led shrink-0 text-[18px]">
                              {count} · {share}%
                            </span>
                          )}
                          {live.revealPayload && isCorrect && (
                            <Icon name="check" className="text-[20px] text-ink" aria-label="Correct" />
                          )}
                        </li>
                      )
                    })}
                  </ul>

                  {current.voidedAt && (
                    <Notice tone="warn" title="This question is voided" className="mt-4">
                      It contributes nothing to any score, and it leaves the number of questions
                      marks are out of.
                      {current.voidReason && <p className="mt-1">Reason: {current.voidReason}</p>}
                    </Notice>
                  )}

                  {/* Void is available live and retroactively (§6.6), so it sits
                      with the question rather than in the transition controls. */}
                  <div className="mt-4 flex">
                    <VoidQuestion
                      sessionId={sessionId}
                      quizId={live.quizId}
                      questionId={current.questionId}
                      questionNumber={(live.currentIndex ?? 0) + 1}
                      isVoided={current.voidedAt !== null}
                      canReverse={capabilities.data?.includes('manage_course') ?? false}
                      onDone={() => {
                        void queryClient.invalidateQueries({ queryKey: ['session-questions', sessionId] })
                        void queryClient.invalidateQueries({ queryKey: ['live-session', sessionId] })
                        void queryClient.invalidateQueries({ queryKey: ['participants', sessionId] })
                      }}
                    />
                  </div>
                </div>
              )}

              {live.state === 'ENDED' && (
                <Notice tone="good" title="Session ended" className="mt-6">
                  Results are frozen. Standings are recomputed for the course.
                </Notice>
              )}

              {/* Abandoned before a question was reached (the idle watchdog, or
                  an older Abandon), so there is no current question to show.
                  Said plainly rather than leaving an empty board. */}
              {live.state === 'ABANDONED' && !current && (
                <Notice tone="neutral" title="Session abandoned">
                  It never reached a question, so nobody was marked. It counts toward no one's
                  standing. Delete it below to free the section to be opened again.
                </Notice>
              )}
            </div>
          </section>

          <Controls
            state={live.state}
            isLast={isLast}
            busy={advance.isPending}
            confirming={confirming}
            onConfirm={setConfirming}
            onAction={(action) => advance.mutate(action)}
          />

        </div>

        <div className="space-y-4">
          {/* The one number to watch while a question is open: blue, under a
              blue bar, the same blue the projector counts answers in. */}
          <section className="border-t-[8px] border-shape-blue pt-4">
            <div>
              <p className="flex items-baseline gap-2">
                <Roll value={String(progress.data?.answered ?? 0)} className="led text-[64px] text-action" />
                <span className="text-[22px] font-bold">/ {progress.data?.participants ?? 0}</span>
                <span className="ml-1 text-[13px] font-bold uppercase tracking-[0.16em]">answered</span>
              </p>
              <div className="mt-3 h-3 overflow-hidden bg-surface-raised">
                <div
                  className="h-full bg-action transition-[width] duration-500 ease-out"
                  style={{
                    width: `${
                      (progress.data?.participants ?? 0) > 0
                        ? ((progress.data!.answered / progress.data!.participants) * 100).toFixed(1)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="mt-3 text-[13px] text-ink-muted">
                Updates about once a second. Individual answers are never shown live.
              </p>
            </div>
          </section>

          <SuspendedPanel sessionId={sessionId} state={live.state} />

          <Card title={live.state === 'LOBBY' ? 'Joined' : 'Participants'}>
            {(participants.data ?? []).length === 0 ? (
              <p className="px-5 py-6 text-[15px] text-ink-muted">Nobody has joined yet.</p>
            ) : (
              <ul className="max-h-96 overflow-y-auto">
                {(participants.data ?? []).map((p) => (
                  <li
                    key={p.studentId}
                    className="flex items-center justify-between gap-2 border-t border-line px-5 py-2.5 text-[15px] first:border-t-0"
                  >
                    <span className="truncate">{p.displayName}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      {p.suspended && <Badge tone="bad">suspended</Badge>}
                      {p.lateJoin && <Badge>late</Badge>}
                      {p.sessionRank !== null && (
                        <span className="text-[13px] text-ink-muted">
                          <span className="led text-[20px] text-ink">{p.sessionRank}</span> ·{' '}
                          {p.totalPoints}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <Card title="Questions" className="mt-4">
        <Table head={['#', 'Question', 'Answered', 'State']}>
          {questionList.map((q, i) => (
            <tr key={q.questionId} className="data-row">
              <td className="px-5 py-2.5">
                <span className="led text-[20px]">{i + 1}</span>
              </td>
              {/* One line per row, display maths included: a $$…$$ block
                  would otherwise break the row height of the whole table. */}
              <td className="max-w-md truncate px-5 py-2">
                <MarkdownMath source={q.snapshot.textMd} singleLine />
              </td>
              <td className="tabular px-5 py-2">{q.answeredCount}</td>
              <td className="px-5 py-2">
                {q.voidedAt ? (
                  <Badge tone="warn">voided</Badge>
                ) : i === live.currentIndex ? (
                  <Badge tone="accent">current</Badge>
                ) : q.closeRequestedAt ? (
                  <Badge tone="good">closed</Badge>
                ) : (
                  <span className="text-xs text-ink-faint">—</span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      {/* Kept at the foot of the page, away from Force close and Void: during a
          live question those are what hands are reaching for.

          Deleting is the other way to stop a session, and the only one that
          releases the section — abandoning is terminal and keeps the slot.
          Owner-only (§3.1 delete_entities), with §10's impact preview. */}
      {capabilities.data?.includes('delete_entities') && (
        <div className="mt-10 flex flex-wrap items-center gap-3 border-t-[3px] border-ink pt-6">
          <DeleteWithImpact
            target="session"
            id={sessionId}
            label={`${live.sectionName} — ${live.quizTitle}`}
            onDone={() => navigate(`/admin/courses/${live.courseId}/quizzes`)}
          />
          <span className="text-[13px] text-ink-muted">
            Removes this session and frees the section to be opened again.
          </span>
        </div>
      )}
    </AdminShell>
  )
}

/**
 * Students the focus rules have suspended, each with why and a way back.
 *
 * Shown only once someone is suspended. A suspended student's quiz does not
 * count. A suspension is a deterrent, not a finding — a phone call, a dropped
 * Wi-Fi, a mis-tap out of full screen all look the same from here — so
 * reinstating is one click and needs no reason, and stays possible after the
 * quiz has ended: the session is ranked again and their answers count.
 */
function SuspendedPanel({ sessionId, state }: { sessionId: string; state: SessionState }) {
  const queryClient = useQueryClient()
  const running = focusRulesApply(state)
  const suspensions = useQuery({
    queryKey: ['suspensions', sessionId],
    queryFn: () => getSessionSuspensions(sessionId),
    // Asking applies the rules, so a student who never came back appears on time.
    refetchInterval: running ? 3000 : false,
  })
  const reinstate = useMutation({
    mutationFn: (studentId: string) => reinstateStudent(sessionId, studentId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['suspensions', sessionId] })
      // They are back on the roll, and in the ranking.
      void queryClient.invalidateQueries({ queryKey: ['participants', sessionId] })
      void queryClient.invalidateQueries({ queryKey: ['progress', sessionId] })
    },
  })

  const data = suspensions.data
  if (!data || data.suspended.length === 0) return null
  const over = state === 'ENDED' || state === 'ABANDONED'

  return (
    <section className="border-t-[8px] border-shape-red pt-4" aria-labelledby="suspended-title">
      <h2 id="suspended-title" className="flex items-baseline gap-3">
        <span className="led text-[40px] text-shape-red">{data.suspended.length}</span>
        <span className="text-[22px] font-extrabold uppercase leading-tight">Suspended</span>
      </h2>
      <p className="mt-1 text-[13px] text-ink-muted">
        {over
          ? 'The quiz does not count for them unless you reinstate them. Reinstating counts the answers they gave before the suspension.'
          : 'The quiz does not count for them, and nothing more is accepted from them, unless you reinstate them.'}
      </p>
      <ul className="mt-3 border-b-[1.5px] border-line">
        {data.suspended.map((s) => (
          <li
            key={s.studentId}
            className="flex items-center justify-between gap-3 border-t-[1.5px] border-line py-2.5"
          >
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{s.displayName}</span>
              <span className="block text-[13px] text-ink-muted">
                {suspendReasonLabel(s.reason, data.awayLimitMs, data.maxLeaves)}
              </span>
            </span>
            <Button
              size="sm"
              busy={reinstate.isPending && reinstate.variables === s.studentId}
              onClick={() => reinstate.mutate(s.studentId)}
            >
              Reinstate
            </Button>
          </li>
        ))}
      </ul>
      {reinstate.isError && (
        <p className="mt-2 text-[13px] font-semibold text-bad">{describeError(reinstate.error)}</p>
      )}
    </section>
  )
}

function Controls({
  state,
  isLast,
  busy,
  confirming,
  onConfirm,
  onAction,
}: {
  state: SessionState
  isLast: boolean
  busy: boolean
  confirming: TransitionAction | null
  onConfirm: (action: TransitionAction | null) => void
  onAction: (action: TransitionAction) => void
}) {
  // Only actions §4.2 permits from this state are offered. The database refuses
  // the rest anyway; not rendering them keeps the panel honest.
  const available: Array<{
    action: TransitionAction
    label: string
    needsConfirm?: boolean
    confirmHint?: string
    primary?: boolean
  }> = []

  switch (state) {
    case 'LOBBY':
      available.push({ action: 'START', label: 'Start quiz', primary: true })
      // No Abandon here. §4.2 permits LOBBY -> ABANDONED and the idle watchdog
      // still uses it, but as an instructor control it was the wrong offer:
      // abandoning keeps the section's slot, so the section could never sit the
      // quiz again. Delete does what stopping a lobby actually means and gives
      // the section back. END stays illegal from here, correctly — it would mark
      // students out of questions nobody was asked.
      break
    case 'QUESTION_ACTIVE':
      available.push({ action: 'FORCE_CLOSE', label: 'Force close', primary: true })
      available.push({ action: 'PAUSE', label: 'Pause' })
      break
    case 'SHOWING_STATS':
      if (!isLast) available.push({ action: 'NEXT', label: 'Next question', primary: true })
      available.push({ action: 'SHOW_LEADERBOARD', label: 'Show leaderboard' })
      available.push({ action: 'PAUSE', label: 'Pause' })
      available.push({ action: 'END', label: 'End session', needsConfirm: true })
      break
    case 'TRANSITION_COUNTDOWN':
      available.push({ action: 'PAUSE', label: 'Pause' })
      break
    case 'LEADERBOARD':
      if (!isLast) available.push({ action: 'NEXT', label: 'Next question', primary: true })
      available.push({ action: 'END', label: 'End session', needsConfirm: true })
      break
    case 'PAUSED':
      available.push({ action: 'RESUME', label: 'Resume', primary: true })
      available.push({ action: 'END', label: 'End session', needsConfirm: true })
      break
    case 'ENDED':
    case 'ABANDONED':
      break
  }

  if (available.length === 0) return null

  return (
    <section>
      <div className="flex flex-wrap items-center gap-3 py-1">
        {available.map(({ action, label, needsConfirm, confirmHint, primary }) =>
          confirming === action ? (
            <span
              key={action}
              className="flex flex-wrap items-center gap-2 bg-bad-wash px-3 py-2"
            >
              <span className="text-[15px] font-bold uppercase tracking-[0.06em] text-bad">{label}?</span>
              {/* The consequence, not just the question. A confirmation that
                  only says "are you sure?" is one that gets clicked through. */}
              {confirmHint && (
                <span className="w-full max-w-prose text-[13px] text-ink">{confirmHint}</span>
              )}
              <Button size="sm" variant="danger" busy={busy} onClick={() => onAction(action)}>
                Confirm
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onConfirm(null)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Button
              key={action}
              variant={primary ? 'primary' : action === 'PAUSE' ? 'hold' : action === 'END' ? 'stop' : 'secondary'}
              size="lg"
              busy={busy && !needsConfirm}
              onClick={() => (needsConfirm ? onConfirm(action) : onAction(action))}
            >
              {label}
            </Button>
          ),
        )}
      </div>
    </section>
  )
}

function StateBadge({ state }: { state: SessionState }) {
  const tone =
    state === 'ENDED' || state === 'ABANDONED'
      ? 'neutral'
      : state === 'PAUSED'
        ? 'warn'
        : state === 'QUESTION_ACTIVE'
          ? 'accent'
          : 'good'
  // A solid block for a session that is running — red while a question is
  // open, black otherwise — and an outline once it has stopped. The lamp and the
  // word carry it too, so nothing depends on the colour.
  const live = tone === 'accent' || tone === 'good'
  return (
    <span
      className={[
        'inline-flex items-center gap-2 px-3 py-1.5',
        tone === 'accent'
          ? 'bg-accent text-paper'
          : tone === 'good'
            ? 'bg-ink text-paper'
            : tone === 'warn'
              ? 'bg-warn-fill text-ink'
              : 'border-[3px] border-ink text-ink',
      ].join(' ')}
    >
      <Lamp on={live} onColour={tone === 'accent' || tone === 'good'} />
      <Roll value={state.replace(/_/g, ' ')} className="text-[13px] font-bold uppercase tracking-[0.16em]" />
    </span>
  )
}

function explainTransitionError(code?: string): string {
  switch (code) {
    case 'ERR_STALE_STATE':
      // The double-click case. Not a fault — the first click already landed.
      return 'The session had already moved on, so nothing was skipped. The panel has refreshed.'
    case 'ERR_ILLEGAL_TRANSITION':
      return 'That is not a legal move from the current state.'
    case 'ERR_NO_MORE_QUESTIONS':
      return 'This was the last question — end the session instead.'
    case 'ERR_NOT_PAUSED':
      return 'The session is not paused.'
    default:
      return 'That did not go through — try again.'
  }
}
