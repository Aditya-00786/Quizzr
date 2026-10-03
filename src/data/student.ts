/**
 * The student's side of the wire (PRD §8.1, §5.1, §5.3, §4.4).
 *
 * Every call here is an RPC. A student never selects from a table directly, and
 * the four failure modes of joining — wrong domain, not enrolled, wrong section,
 * closed session — come back as distinct codes because they need four different
 * screens (§8.1).
 */

import { supabase } from './client.ts'

export type JoinFailure =
  | 'ERR_DOMAIN'
  | 'ERR_NO_SESSION'
  | 'ERR_NOT_ENROLLED'
  | 'ERR_WRONG_SECTION'
  | 'ERR_SESSION_CLOSED'
  /** Entry closed by the instructor. Not the same as the session having ended. */
  | 'ERR_ENTRY_LOCKED'

export type JoinResult =
  | {
      ok: true
      sessionId: string
      state: string
      studentId: string
      displayName: string
      /** For the in-quiz header. Fixed for the life of the session. */
      courseCode: string
      quizTitle: string
    }
  | {
      ok: false
      error: JoinFailure
      /** Only true for a campus account that failed the roster check (§3.5.1). */
      canRequestAccess: boolean
      courseId?: string
      yourSection?: string
    }

export async function joinSession(joinCode: string): Promise<JoinResult> {
  const { data, error } = await supabase.rpc('join_session', {
    p_join_code: joinCode.trim().toUpperCase(),
  })
  if (error) throw new Error(`joinSession: ${error.message}`)
  return data as JoinResult
}

export interface ActiveQuestion {
  ok: true
  questionId: string
  index: number
  total: number
  /**
   * Null for students, by design — they read the question off the projector, so
   * a shared join code is not enough to sit the quiz from elsewhere. Staff (the
   * live panel) still receive it.
   */
  textMd: string | null
  options: Array<{ optionId: string; orderIndex: number; textMd: string }>
  basePoints: number
  timeLimitMs: number
  questionStartedAt: string
  deadlineAt: string
  voided: boolean
}

export type ActiveQuestionResult = ActiveQuestion | { ok: false; error: string; state?: string }

export async function getActiveQuestion(sessionId: string): Promise<ActiveQuestionResult> {
  const { data, error } = await supabase.rpc('get_active_question', { p_session_id: sessionId })
  if (error) throw new Error(`getActiveQuestion: ${error.message}`)
  return data as ActiveQuestionResult
}

/**
 * §5.3 — returns { accepted, reason } and NEVER correctness. The phone shows
 * "Submitted" only after this resolves; showing it on tap would be the client
 * refereeing (P1).
 */
export async function submitAnswer(input: {
  sessionId: string
  questionId: string
  optionId: string
}): Promise<{ accepted: boolean; reason: string }> {
  const { data, error } = await supabase.rpc('submit_answer', {
    p_session_id: input.sessionId,
    p_question_id: input.questionId,
    p_option_id: input.optionId,
  })
  if (error) throw new Error(`submitAnswer: ${error.message}`)
  return data as { accepted: boolean; reason: string }
}

// ---------------------------------------------------------------------------
// §4.4 — clock synchronisation
// ---------------------------------------------------------------------------

export interface ServerClock {
  offsetMs: number
  rttMs: number
}

/**
 * Median of three samples, discarding the slowest round trip. Countdowns then
 * render against deadlineAt − (clientNow + offset), so a phone whose clock is
 * ten minutes fast still shows a correct countdown.
 */
export async function measureServerClock(): Promise<ServerClock> {
  const samples: ServerClock[] = []

  for (let i = 0; i < 3; i++) {
    const before = Date.now()
    const { data, error } = await supabase.rpc('get_server_time')
    const after = Date.now()
    if (error) throw new Error(`get_server_time: ${error.message}`)
    const rttMs = after - before
    samples.push({ offsetMs: Date.parse(data as string) - (before + rttMs / 2), rttMs })
  }

  samples.sort((a, b) => a.rttMs - b.rttMs)
  const kept = samples.slice(0, 2)
  return {
    offsetMs: Math.round(kept.reduce((s, x) => s + x.offsetMs, 0) / kept.length),
    rttMs: Math.round(kept.reduce((s, x) => s + x.rttMs, 0) / kept.length),
  }
}

/** Milliseconds remaining until an absolute server deadline, never negative. */
export function msUntil(deadlineAt: string, clock: ServerClock): number {
  return Math.max(0, Date.parse(deadlineAt) - (Date.now() + clock.offsetMs))
}

/**
 * The single row a student subscribes to (§12). Never answers, never
 * session_progress, never session_participants.
 */
export function watchSession(
  sessionId: string,
  onChange: (row: Record<string, unknown>) => void,
): () => void {
  const channel = supabase
    .channel(`session:${sessionId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'sessions', filter: `id=eq.${sessionId}` },
      (message) => onChange(message.new as Record<string, unknown>),
    )
    .subscribe()

  return () => {
    void supabase.removeChannel(channel)
  }
}

export interface MyAnswer {
  questionId: string
  optionId: string
  /** Null until the question closes and scoring runs (§5.4). */
  isCorrect: boolean | null
  pointsAwarded: number | null
}

/**
 * This student's own answers in one session.
 *
 * Exists so the reveal verdict survives a reload. The phone otherwise remembers
 * submissions in component state only, and after a refresh a correctly answered
 * question was reported to the student as unanswered.
 */
export async function getMyAnswers(sessionId: string): Promise<MyAnswer[]> {
  const { data, error } = await supabase.rpc('my_session_answers', {
    p_session_id: sessionId,
  })
  if (error) throw new Error(`getMyAnswers: ${error.message}`)
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    questionId: row.question_id as string,
    optionId: row.option_id as string,
    isCorrect: (row.is_correct as boolean | null) ?? null,
    pointsAwarded: (row.points_awarded as number | null) ?? null,
  }))
}

export interface PublicSessionState {
  id: string
  state: string
  currentIndex: number | null
  questionStartedAt: string | null
  deadlineAt: string | null
  nextQuestionStartAt: string | null
  revealPayload: Record<string, unknown> | null
  totalQuestions: number
  /** The instructor has closed entry to new students. */
  entryLocked: boolean
}

export async function getSessionState(sessionId: string): Promise<PublicSessionState | null> {
  const { data, error } = await supabase
    .from('v_session_public')
    .select('*')
    .eq('id', sessionId)
    .maybeSingle()
  if (error) throw new Error(`getSessionState: ${error.message}`)
  if (!data) return null
  return {
    id: data.id,
    state: data.state,
    entryLocked: data.entry_locked === true,
    currentIndex: data.current_index,
    questionStartedAt: data.question_started_at,
    deadlineAt: data.deadline_at,
    nextQuestionStartAt: data.next_question_start_at,
    revealPayload: data.reveal_payload,
    totalQuestions: data.total_questions,
  }
}

// There is deliberately no courseIdForJoinCode() here. A student who is not on
// the roster cannot read the sessions row at all — the policy is scoped to their
// own section — so any such helper would return null for precisely the students
// who need it. join_session() returns courseId alongside ERR_NOT_ENROLLED, and
// request_access() resolves the course from the join code server-side.

// ---------------------------------------------------------------------------
// The student's dashboard, and the quiz they were in
// ---------------------------------------------------------------------------

export interface MyEnrolment {
  courseId: string
  courseCode: string
  courseName: string
  sectionName: string
}

/** The courses the student is on, with their section in each. */
export async function myEnrolments(): Promise<MyEnrolment[]> {
  const { data, error } = await supabase.rpc('my_enrolments')
  if (error) throw new Error(`myEnrolments: ${error.message}`)
  return ((data ?? []) as Array<Record<string, string>>).map((row) => ({
    courseId: row.course_id!,
    courseCode: row.course_code!,
    courseName: row.course_name!,
    sectionName: row.section_name!,
  }))
}

export interface ResumableSession {
  sessionId: string
  joinCode: string
  /** Anything but ENDED or ABANDONED. LOBBY means it has not started yet. */
  state: string
  quizTitle: string
  courseCode: string
  courseName: string
  sectionName: string
}

/**
 * The most recent quiz the student joined that is still going, or null.
 * Rejoining is joining again with its code: the server lets an existing
 * participant back in even after entry is locked.
 */
export async function myResumableSession(): Promise<ResumableSession | null> {
  const { data, error } = await supabase.rpc('my_resumable_session')
  if (error) throw new Error(`myResumableSession: ${error.message}`)
  const row = ((data ?? []) as Array<Record<string, string>>)[0]
  if (!row) return null
  return {
    sessionId: row.session_id!,
    joinCode: row.join_code!,
    state: row.state!,
    quizTitle: row.quiz_title!,
    courseCode: row.course_code!,
    courseName: row.course_name!,
    sectionName: row.section_name!,
  }
}
