/**
 * Voiding a question, and the notices a TA's void generates (PRD §6.6).
 *
 * Void is the only correction mechanism: it applies to everyone who sat the
 * quiz, with no per-student adjustment and no excused status. That uniformity is
 * the whole point — it is what makes the mechanism defensible.
 */

import { supabase } from './client.ts'
import type { SuspendReason } from '../core/focusRules.ts'

export interface VoidResult {
  ok: boolean
  voided?: boolean
  propagated?: boolean
  appliedTo?: Array<{ sessionId: string; ranked: number }>
  notifiedStaff?: boolean
  error?: string
  message?: string
}

async function invoke(body: Record<string, unknown>): Promise<VoidResult> {
  const { data, error } = await supabase.functions.invoke('void_question', { body })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try {
        return (await context.json()) as VoidResult
      } catch {
        /* fall through */
      }
    }
    throw new Error(`void_question: ${error.message}`)
  }
  return data as VoidResult
}

/**
 * §6.6 — propagation defaults to true. A bad question is bad in every room, and
 * leaving it live in one section breaks the comparability that combined
 * standings depend on. Declining is allowed and recorded.
 */
export async function voidQuestion(input: {
  sessionId: string
  questionId: string
  reason: string
  propagate?: boolean
}): Promise<VoidResult> {
  return await invoke({
    sessionId: input.sessionId,
    questionId: input.questionId,
    reason: input.reason,
    propagate: input.propagate !== false,
  })
}

/** Owners and co-instructors only — a TA's void is reversible by them (§6.6). */
export async function unvoidQuestion(input: {
  sessionId: string
  questionId: string
  propagate?: boolean
}): Promise<VoidResult> {
  return await invoke({
    sessionId: input.sessionId,
    questionId: input.questionId,
    unvoid: true,
    propagate: input.propagate !== false,
  })
}

/** How many other deliveries a void would reach, shown before confirming. */
export async function countSiblingDeliveries(
  quizId: string,
  sessionId: string,
): Promise<number> {
  const { count } = await supabase
    .from('sessions')
    .select('id', { count: 'exact', head: true })
    .eq('quiz_id', quizId)
    .is('deleted_at', null)
    .neq('id', sessionId)
  return count ?? 0
}

// ---------------------------------------------------------------------------

export interface StaffNotification {
  id: string
  kind: 'ta_void' | 'ta_unvoid' | 'quiz_deleted' | 'settings_changed'
  createdAt: string
  payload: {
    questionId?: string
    sessionId?: string
    reason?: string | null
    actorEmail?: string
    propagatedTo?: number
  }
}

export async function listUnacknowledged(courseId: string): Promise<StaffNotification[]> {
  const { data, error } = await supabase
    .from('staff_notifications')
    .select('id, kind, created_at, payload')
    .eq('course_id', courseId)
    .is('acknowledged_at', null)
    .order('created_at', { ascending: false })
  if (error) throw new Error(`listUnacknowledged: ${error.message}`)

  return (data ?? []).map((n) => ({
    id: n.id,
    kind: n.kind,
    createdAt: n.created_at,
    payload: n.payload,
  }))
}

export async function acknowledge(notificationId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('staff_notifications')
    .update({ acknowledged_by: userId, acknowledged_at: new Date().toISOString() })
    .eq('id', notificationId)
  if (error) throw new Error(`acknowledge: ${error.message}`)
}

// ---------------------------------------------------------------------------
// Session results grid (§9.5)
// ---------------------------------------------------------------------------

export type CellState = 'correct' | 'incorrect' | 'unanswered' | 'voided'

export interface ResultCell {
  state: CellState
  pointsAwarded: number | null
  elapsedMs: number | null
}

export interface ResultRow {
  studentId: string
  studentName: string
  displayName: string
  bitsId: string | null
  email: string
  sectionName: string
  correctCount: number
  totalPoints: number
  totalTimeMs: number
  sessionRank: number | null
  sessionMarks: number | null
  /** Suspended for leaving the quiz: not ranked, and the quiz does not count for them. */
  suspended: SuspendReason | null
  cells: ResultCell[]
}

export interface SessionResults {
  questions: Array<{ questionId: string; orderIndex: number; voided: boolean; delivered: boolean }>
  rows: ResultRow[]
}

/**
 * The student × question grid of §9.5 — correct / incorrect / unanswered /
 * voided per cell, with points and elapsed time.
 *
 * Staff-only by RLS. An unanswered cell and a voided cell are shown differently
 * on purpose: one is the student's doing and the other is not.
 */
export async function getSessionResults(sessionId: string): Promise<SessionResults> {
  const questions = await supabase
    .from('session_questions')
    .select('question_id, order_index, voided_at, started_at')
    .eq('session_id', sessionId)
    .order('order_index')
  if (questions.error) throw new Error(`getSessionResults.questions: ${questions.error.message}`)

  const participants = await supabase
    .from('session_participants')
    // Identity is embedded rather than fetched separately: a second query keyed
    // on 400 student ids is ~15 KB of URL and answers 414 (PRD §13 scale).
    .select(
      'student_id, display_name, correct_count, total_points, total_time_ms, session_rank, session_marks, suspended_at, suspend_reason, roster(student_name, bits_id, email, sections!roster_section_id_course_id_fkey(name))',
    )
    .eq('session_id', sessionId)
  if (participants.error) throw new Error(`getSessionResults.participants: ${participants.error.message}`)

  const answers = await supabase
    .from('answers')
    .select('student_id, question_id, is_correct, points_awarded, elapsed_ms')
    .eq('session_id', sessionId)
  if (answers.error) throw new Error(`getSessionResults.answers: ${answers.error.message}`)

  const questionList = (questions.data ?? []).map((q) => ({
    questionId: q.question_id as string,
    orderIndex: q.order_index as number,
    voided: q.voided_at !== null,
    delivered: q.started_at !== null,
  }))

  const byStudent = new Map<string, Map<string, Record<string, unknown>>>()
  for (const a of answers.data ?? []) {
    const student = a.student_id as string
    const map = byStudent.get(student) ?? new Map()
    map.set(a.question_id as string, a)
    byStudent.set(student, map)
  }

  const rows: ResultRow[] = (participants.data ?? []).map((p) => {
    const mine = byStudent.get(p.student_id as string) ?? new Map()
    const roster = p.roster as unknown as {
      student_name: string
      bits_id: string | null
      email: string
      sections: { name: string } | Array<{ name: string }> | null
    } | null
    const section = Array.isArray(roster?.sections) ? roster?.sections[0] : roster?.sections

    return {
      studentId: p.student_id,
      // The roster name is authoritative in analytics and exports; the public
      // display name is only for boards students see (§8.4).
      studentName: roster?.student_name ?? p.display_name,
      displayName: p.display_name,
      bitsId: roster?.bits_id ?? null,
      email: roster?.email ?? '',
      sectionName: section?.name ?? '',
      correctCount: p.correct_count,
      totalPoints: p.total_points,
      totalTimeMs: p.total_time_ms,
      sessionRank: p.session_rank,
      sessionMarks: p.session_marks,
      suspended: p.suspended_at !== null ? ((p.suspend_reason ?? 'AWAY_TOO_LONG') as SuspendReason) : null,
      cells: questionList.map((q) => {
        if (q.voided) return { state: 'voided' as const, pointsAwarded: null, elapsedMs: null }
        const answer = mine.get(q.questionId)
        if (!answer) return { state: 'unanswered' as const, pointsAwarded: null, elapsedMs: null }
        return {
          state: (answer.is_correct ? 'correct' : 'incorrect') as CellState,
          pointsAwarded: (answer.points_awarded ?? null) as number | null,
          elapsedMs: (answer.elapsed_ms ?? null) as number | null,
        }
      }),
    }
  })

  rows.sort((a, b) => (a.sessionRank ?? 9999) - (b.sessionRank ?? 9999))
  return { questions: questionList, rows }
}
