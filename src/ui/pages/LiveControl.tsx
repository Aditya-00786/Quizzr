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
  listParticipants,
  listSessionQuestions,
  setEntryLock,
  watchSessionRow,
} from '@data/liveSession.ts'
import { supabase } from '@data/client.ts'
import { myCapabilities } from '@data/courses.ts'
import type { SessionState, TransitionAction } from '@core/types.ts'
import { Badge, Button, Card, Notice, Table } from '../components/primitives.tsx'
import { MarkdownMath } from '../components/MarkdownMath.tsx'
import { VoidQuestion } from '../components/VoidQuestion.tsx'
import { VoidNotices } from '../components/VoidNotices.tsx'
import { DeleteWithImpact } from '../components/DeleteWithImpact.tsx'
import { AdminShell, NoCapability } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { useCountdown, useServerClock, formatSeconds } from '../hooks/useServerClock.ts'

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
    onError: (e: Error) => setLastError(e.message),
  })

  const entryLock = useMutation({
    mutationFn: (locked: boolean) => setEntryLock(sessionId, locked),
    onSuccess: () => {
      setLastError(null)
      void queryClient.invalidateQueries({ queryKey: ['live-session', sessionId] })
    },
    onError: (e: Error) => setLastError(e.message),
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
          <Link to={`/admin/courses/${live.courseId}/quizzes`} className="text-xs text-ink-muted hover:underline">
            ← {live.quizTitle}
          </Link>
          <h1 className="mt-1 flex items-center gap-3 text-xl font-semibold tracking-tight">
            {live.sectionName}
            <StateBadge state={live.state} />
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            Join code{' '}
            <code className="tabular rounded bg-surface-sunken px-1.5 py-0.5 font-mono tracking-widest">
              {live.joinCode}
            </code>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(pending.data ?? 0) > 0 && (
            <Link
              to={`/admin/courses/${live.courseId}/requests`}
              className="flex items-center gap-2 rounded-md border border-accent/30 bg-accent-wash px-3 py-1.5 text-sm text-accent hover:bg-accent-wash/70"
            >
              <Badge tone="accent" className="tabular">
                {pending.data}
              </Badge>
              access {pending.data === 1 ? 'request' : 'requests'}
            </Link>
          )}
          <Link
            to={`/admin/sessions/${sessionId}/results`}
            className="inline-flex h-10 items-center rounded-md border border-line-strong px-4 text-[15px] font-medium hover:bg-surface-sunken"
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
            {live.entryLocked ? 'Entry locked' : 'Lock entry'}
          </Button>
          <Button
            onClick={() =>
              window.open(`/project/${sessionId}`, 'quizzr-projector', 'width=1920,height=1080')
            }
          >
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
          <Card>
            <div className="p-5">
              {live.state === 'LOBBY' && (
                <div>
                  <p className="text-sm text-ink-muted">
                    Waiting to start. Students are joining with the code above.
                  </p>
                  <p className="mt-4 text-3xl font-semibold tabular">
                    {participants.data?.length ?? 0}
                    <span className="ml-2 text-sm font-normal text-ink-muted">joined</span>
                  </p>
                </div>
              )}

              {current && live.state !== 'LOBBY' && (
                <div>
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="text-xs font-medium uppercase tracking-wide text-ink-faint">
                      Question {(live.currentIndex ?? 0) + 1} of {questionList.length}
                    </p>
                    {live.state === 'QUESTION_ACTIVE' && (
                      <p className="tabular text-2xl font-semibold">
                        {formatSeconds(remainingMs)}s
                      </p>
                    )}
                    {live.state === 'TRANSITION_COUNTDOWN' && (
                      <p className="tabular text-sm text-ink-muted">
                        next in {formatSeconds(countdown.remainingMs)}s
                      </p>
                    )}
                  </div>

                  <div className="mt-3 text-[17px]">
                    <MarkdownMath source={current.snapshot.textMd} block />
                  </div>

                  <ul className="mt-4 space-y-2">
                    {current.snapshot.options.map((option, i) => {
                      const isCorrect =
                        live.revealPayload?.correctOptionIds.includes(option.optionId) ?? false
                      const count = live.revealPayload?.distribution[option.optionId] ?? 0
                      const total = live.revealPayload?.answered ?? 0
                      const share = total > 0 ? Math.round((count / total) * 100) : 0

                      return (
                        <li
                          key={option.optionId}
                          className={[
                            'flex items-center gap-3 rounded-md border px-3 py-2 text-sm',
                            live.revealPayload && isCorrect
                              ? 'border-good bg-good-wash'
                              : 'border-line',
                          ].join(' ')}
                        >
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-line text-xs font-medium">
                            {'ABCDEF'[i]}
                          </span>
                          <span className="min-w-0 flex-1">
                            <MarkdownMath source={option.textMd} />
                          </span>
                          {/* The distribution appears only after the question
                              closes — never while it is open (§4.1). */}
                          {live.revealPayload && (
                            <span className="tabular shrink-0 text-xs text-ink-muted">
                              {count} · {share}%
                            </span>
                          )}
                          {live.revealPayload && isCorrect && (
                            <span className="shrink-0 text-good">✓</span>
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
                <Notice tone="good" title="Session ended">
                  Results are frozen. Standings are recomputed for the course.
                </Notice>
              )}
            </div>
          </Card>

          <Controls
            state={live.state}
            isLast={isLast}
            busy={advance.isPending}
            confirming={confirming}
            onConfirm={setConfirming}
            onAction={(action) => advance.mutate(action)}
          />

          {/* Deleting is the other way to stop a session, and the only one that
              releases the section — abandoning is terminal and keeps the slot.
              Owner-only (§3.1 delete_entities), with §10's impact preview. */}
          {capabilities.data?.includes('delete_entities') && (
            <div className="flex flex-wrap items-center gap-3">
              <DeleteWithImpact
                target="session"
                id={sessionId}
                label={`${live.sectionName} — ${live.quizTitle}`}
                onDone={() => navigate(`/admin/courses/${live.courseId}/quizzes`)}
              />
              <span className="text-xs text-ink-faint">
                Removes this session and frees the section to be opened again.
              </span>
            </div>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Answered">
            <div className="p-5">
              <p className="tabular text-3xl font-semibold">
                {progress.data?.answered ?? 0}
                <span className="text-ink-faint"> / {progress.data?.participants ?? 0}</span>
              </p>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-sunken">
                <div
                  className="h-full bg-accent transition-all"
                  style={{
                    width: `${
                      (progress.data?.participants ?? 0) > 0
                        ? ((progress.data!.answered / progress.data!.participants) * 100).toFixed(1)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-ink-faint">
                Updates about once a second. Individual answers are never shown live.
              </p>
            </div>
          </Card>

          <Card title={live.state === 'LOBBY' ? 'Joined' : 'Participants'}>
            {(participants.data ?? []).length === 0 ? (
              <p className="px-5 py-6 text-sm text-ink-muted">Nobody has joined yet.</p>
            ) : (
              <ul className="max-h-96 overflow-y-auto">
                {(participants.data ?? []).map((p) => (
                  <li
                    key={p.studentId}
                    className="flex items-center justify-between gap-2 border-t border-line px-5 py-2 text-sm first:border-t-0"
                  >
                    <span className="truncate">{p.displayName}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      {p.lateJoin && <Badge>late</Badge>}
                      {p.sessionRank !== null && (
                        <span className="tabular text-xs text-ink-muted">
                          #{p.sessionRank} · {p.totalPoints}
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
              <td className="tabular px-5 py-2 text-xs text-ink-faint">{i + 1}</td>
              <td className="max-w-md truncate px-5 py-2">
                <MarkdownMath source={q.snapshot.textMd} />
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
    </AdminShell>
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
      // §4.2 has always permitted LOBBY -> ABANDONED; it was simply never
      // offered, so a session opened by mistake could only be left sitting
      // there. Note END is NOT legal from here, and should not be: ending marks
      // students out of what they were asked, and nobody was asked anything.
      available.push({
        action: 'ABANDON',
        label: 'Abandon session',
        needsConfirm: true,
        confirmHint:
          'Nobody is marked and this quiz will not count for this section — it uses none of their dropped-quiz allowance. The section cannot sit this quiz afterwards, so delete the session instead if you mean to run it later.',
      })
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
    <Card>
      <div className="flex flex-wrap items-center gap-2 p-5">
        {available.map(({ action, label, needsConfirm, confirmHint, primary }) =>
          confirming === action ? (
            <span
              key={action}
              className="flex flex-wrap items-center gap-2 rounded-md bg-bad-wash px-3 py-2"
            >
              <span className="text-sm text-bad">{label}?</span>
              {/* The consequence, not just the question. A confirmation that
                  only says "are you sure?" is one that gets clicked through. */}
              {confirmHint && (
                <span className="w-full max-w-prose text-xs text-bad/80">{confirmHint}</span>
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
              variant={primary ? 'primary' : 'secondary'}
              busy={busy && !needsConfirm}
              onClick={() => (needsConfirm ? onConfirm(action) : onAction(action))}
            >
              {label}
            </Button>
          ),
        )}
      </div>
    </Card>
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
  return <Badge tone={tone}>{state.replace(/_/g, ' ').toLowerCase()}</Badge>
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
      return code ?? 'Unknown error'
  }
}
