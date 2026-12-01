/**
 * The live session, from the staff and projector side (PRD §4, §9.4, §12).
 *
 * State transitions go through the advance_session Edge Function and nowhere
 * else. This module never writes sessions.state — if it did, there would be two
 * implementations of the state machine and they would disagree.
 */

import { invokeFunction, supabase, UserError } from './client.ts'
import type { SessionQuestionSnapshot, SessionState, TransitionAction } from '../core/types.ts'
import type { SuspendReason } from '../core/focusRules.ts'

export interface LiveSession {
  id: string
  quizId: string
  quizTitle: string
  courseId: string
  sectionId: string
  sectionName: string
  joinCode: string
  state: SessionState
  currentIndex: number | null
  currentQuestionId: string | null
  questionStartedAt: string | null
  deadlineAt: string | null
  nextQuestionStartAt: string | null
  pausedFromState: string | null
  revealPayload: RevealPayload | null
  totalQuestions: number
  startedAt: string | null
  endedAt: string | null
  /** Entry closed to new students. Rejoins by existing participants still work. */
  entryLocked: boolean
  /** The gap the control panel counts down between questions, per quiz. */
  transitionMs: number
}

/** §5.5 — written only on entry to SHOWING_STATS. Names no individual student. */
export interface RevealPayload {
  questionId: string
  correctOptionIds: string[]
  distribution: Record<string, number>
  answered: number
  participants: number
  voided: boolean
  /** Written with the reveal, never before it. Absent on older payloads. */
  explanationMd?: string | null
}

export interface SessionQuestion {
  questionId: string
  orderIndex: number
  snapshot: SessionQuestionSnapshot
  answeredCount: number
  voidedAt: string | null
  voidReason: string | null
  closeRequestedAt: string | null
}

export async function getLiveSession(sessionId: string): Promise<LiveSession> {
  const { data, error } = await supabase
    .from('sessions')
    .select(
      'id, quiz_id, section_id, join_code, state, current_index, current_question_id, question_started_at, deadline_at, next_question_start_at, paused_from_state, reveal_payload, started_at, ended_at, entry_locked_at, sections(name), quizzes(title, course_id, transition_ms)',
    )
    .eq('id', sessionId)
    .single()
  if (error) throw new Error(`getLiveSession: ${error.message}`)

  const { count } = await supabase
    .from('session_questions')
    .select('question_id', { count: 'exact', head: true })
    .eq('session_id', sessionId)

  const section = data.sections as unknown as { name: string } | null
  const quiz = data.quizzes as unknown as {
    title: string
    course_id: string
    transition_ms: number
  }

  return {
    id: data.id,
    quizId: data.quiz_id,
    quizTitle: quiz.title,
    courseId: quiz.course_id,
    sectionId: data.section_id,
    sectionName: section?.name ?? '',
    joinCode: data.join_code,
    entryLocked: data.entry_locked_at !== null,
    transitionMs: quiz.transition_ms,
    state: data.state,
    currentIndex: data.current_index,
    currentQuestionId: data.current_question_id,
    questionStartedAt: data.question_started_at,
    deadlineAt: data.deadline_at,
    nextQuestionStartAt: data.next_question_start_at,
    pausedFromState: data.paused_from_state,
    revealPayload: data.reveal_payload,
    totalQuestions: count ?? 0,
    startedAt: data.started_at,
    endedAt: data.ended_at,
  }
}

export async function listSessionQuestions(sessionId: string): Promise<SessionQuestion[]> {
  const { data, error } = await supabase
    .from('session_questions')
    .select('question_id, order_index, snapshot, answered_count, voided_at, void_reason, close_requested_at')
    .eq('session_id', sessionId)
    .order('order_index')
  if (error) throw new Error(`listSessionQuestions: ${error.message}`)

  return (data ?? []).map((q) => ({
    questionId: q.question_id,
    orderIndex: q.order_index,
    snapshot: q.snapshot,
    answeredCount: q.answered_count,
    voidedAt: q.voided_at,
    voidReason: q.void_reason,
    closeRequestedAt: q.close_requested_at,
  }))
}

export interface AdvanceResult {
  ok: boolean
  state?: SessionState
  error?: string
  idempotent?: boolean
  currentIndex?: number | null
  deadlineAt?: string | null
}

/**
 * §4.3 — expectedFromState is the optimistic concurrency token. A double-clicked
 * "Next" or a duplicate tab gets ERR_STALE_STATE back rather than skipping a
 * question, so the caller must always pass the state it believes it is in.
 */
export async function advanceSession(input: {
  sessionId: string
  expectedFromState: SessionState
  action: TransitionAction
  transitionCountdownMs?: number
}): Promise<AdvanceResult> {
  const { data, error } = await supabase.functions.invoke('advance_session', { body: input })

  if (error) {
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try {
        return (await context.json()) as AdvanceResult
      } catch {
        /* fall through */
      }
    }
    throw new Error(`advanceSession: ${error.message}`)
  }
  return data as AdvanceResult
}

// ---------------------------------------------------------------------------
// Realtime (§12)
// ---------------------------------------------------------------------------

/**
 * The session row. One subscription, ~2 writes per question, shared by staff,
 * projector and every phone in the room.
 */
export function watchSessionRow(
  sessionId: string,
  onChange: () => void,
): () => void {
  const channel = supabase
    .channel(`session-row:${sessionId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'sessions', filter: `id=eq.${sessionId}` },
      onChange,
    )
    .subscribe()

  return () => {
    void supabase.removeChannel(channel)
  }
}

export interface Progress {
  answered: number
  participants: number
}

/**
 * Answered count for the control panel and projector (§12).
 *
 * Staff-only, and read by polling rather than subscription: the trigger writes
 * session_progress at most once a second, and a 1 Hz poll from the two screens
 * that need it is cheaper than replicating the table to every client.
 */
export async function getProgress(sessionId: string): Promise<Progress> {
  const { data } = await supabase
    .from('session_progress')
    .select('answered_count, participants')
    .eq('session_id', sessionId)
    .maybeSingle()

  if (data) {
    return { answered: data.answered_count, participants: data.participants }
  }

  // Before the first answer there is no progress row; fall back to the roll —
  // those who can answer, so not anyone suspended.
  const { count } = await supabase
    .from('session_participants')
    .select('student_id', { count: 'exact', head: true })
    .eq('session_id', sessionId)
    .is('suspended_at', null)
  return { answered: 0, participants: count ?? 0 }
}

export interface Participant {
  studentId: string
  displayName: string
  joinedAt: string
  lateJoin: boolean
  correctCount: number
  totalPoints: number
  sessionRank: number | null
  /** Suspended for leaving the quiz: not ranked, and the quiz does not count for them. */
  suspended: boolean
}

/** The lobby roll and, after ranking, the staff view of results. */
export async function listParticipants(sessionId: string): Promise<Participant[]> {
  const { data, error } = await supabase
    .from('session_participants')
    .select('student_id, display_name, joined_at, late_join, correct_count, total_points, session_rank, suspended_at')
    .eq('session_id', sessionId)
    .order('joined_at')
  if (error) throw new Error(`listParticipants: ${error.message}`)

  return (data ?? []).map((p) => ({
    studentId: p.student_id,
    displayName: p.display_name,
    joinedAt: p.joined_at,
    lateJoin: p.late_join,
    correctCount: p.correct_count,
    totalPoints: p.total_points,
    sessionRank: p.session_rank,
    suspended: p.suspended_at !== null,
  }))
}

export interface LeaderboardRow {
  rank: number
  displayName: string
  /** Still the ranking key (§5.1). Not printed on student screens. */
  totalPoints: number
  correctCount: number
  /** Questions actually delivered and not voided — the denominator (§6.3). */
  deliveredCount: number
}

/**
 * §8.4 — top 10 by name, with every student tied at rank 10 included. Served by
 * RPC because session_participants is own-row-only for students.
 */
export async function getLeaderboardTop(sessionId: string): Promise<LeaderboardRow[]> {
  const { data, error } = await supabase.rpc('get_leaderboard_top', { p_session_id: sessionId })
  if (error) throw new Error(`getLeaderboardTop: ${error.message}`)
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    rank: r.rank as number,
    displayName: r.display_name as string,
    totalPoints: r.total_points as number,
    correctCount: r.correct_count as number,
    deliveredCount: r.delivered_count as number,
  }))
}

export interface OwnStanding {
  ok: boolean
  /** Suspended for leaving the quiz: it does not count for them, so no place in it. */
  suspended?: boolean
  rank: number | null
  participants: number
  /** Still the ranking key (§5.1). Not printed on student screens. */
  totalPoints: number
  correctCount: number
  deliveredCount: number
  /**
   * Computed server-side and deliberately not shown to students: at the bottom
   * of the board it reads "top 100%". The rank out of the participant count
   * carries the same information without that.
   */
  percentile: number | null
}

export async function getOwnStanding(sessionId: string): Promise<OwnStanding> {
  const { data, error } = await supabase.rpc('get_own_session_standing', {
    p_session_id: sessionId,
  })
  if (error) throw new Error(`getOwnStanding: ${error.message}`)
  return data as OwnStanding
}

/**
 * Close or reopen entry for new students.
 *
 * Not a state transition: a lock is orthogonal to where the quiz has got to, and
 * routing it through advance_session would mean a lock could only be applied in
 * some states and would have to be preserved across every transition.
 */
export async function setEntryLock(sessionId: string, locked: boolean): Promise<void> {
  const { data, error } = await supabase.rpc('set_session_entry_lock', {
    p_session_id: sessionId,
    p_locked: locked,
  })
  if (error) throw new Error(`setEntryLock: ${error.message}`)
  const result = data as { ok: boolean; error?: string }
  if (!result.ok) {
    throw new UserError(
      result.error === 'ERR_FORBIDDEN'
        ? 'Your role on this course does not allow that.'
        : 'Could not change entry. Try again.',
      result.error,
    )
  }
}

/** A student the focus rules have suspended in this session. */
export interface Suspension {
  studentId: string
  displayName: string
  reason: SuspendReason
  suspendedAt: string
}

export interface Suspensions {
  awayLimitMs: number
  maxLeaves: number
  suspended: Suspension[]
}

/**
 * Who is suspended for leaving the quiz, oldest first. Asking also applies the
 * rules, so a student who left and never came back appears on time.
 */
export async function getSessionSuspensions(sessionId: string): Promise<Suspensions> {
  const { data, error } = await supabase.rpc('session_suspensions', { p_session_id: sessionId })
  if (error) throw new Error(`getSessionSuspensions: ${error.message}`)
  const result = data as { ok: boolean } & Partial<Suspensions>
  if (!result.ok) return { awayLimitMs: 0, maxLeaves: 0, suspended: [] }
  return {
    awayLimitMs: result.awayLimitMs ?? 0,
    maxLeaves: result.maxLeaves ?? 0,
    suspended: result.suspended ?? [],
  }
}

/**
 * Lift a suspension, during the quiz or after it. The quiz counts for the
 * student again, with every answer they gave before it: the session is ranked
 * again on the server. Their count of leaves starts again from zero.
 */
export async function reinstateStudent(sessionId: string, studentId: string): Promise<void> {
  const result = await invokeFunction<{ ok: boolean; error?: string }>('reinstate_student', {
    sessionId,
    studentId,
  })
  // Already reinstated (by a colleague, or a second click) is the outcome wanted.
  if (!result.ok && result.error !== 'ERR_NOT_SUSPENDED') {
    throw new UserError(
      result.error === 'ERR_FORBIDDEN'
        ? 'Your role on this course does not allow that.'
        : 'Could not reinstate the student. Try again.',
      result.error,
    )
  }
}

/** Sessions a staff member could be running right now, for the dashboard. */
export async function listLiveSessions(courseId: string): Promise<LiveSession[]> {
  const { data, error } = await supabase
    .from('sessions')
    .select('id, quizzes!inner(course_id)')
    .eq('quizzes.course_id', courseId)
    .is('deleted_at', null)
    .not('state', 'in', '("ENDED","ABANDONED")')
  if (error) throw new Error(`listLiveSessions: ${error.message}`)

  return await Promise.all((data ?? []).map((s) => getLiveSession(s.id)))
}
