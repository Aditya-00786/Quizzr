/**
 * Quizzes and their per-section sessions.
 *
 * §16 puts the quiz schedule in Phase 2, but Phase 1's exit criterion — "a
 * denied student admitted end to end" — needs a join code, and a join code
 * only exists on a session. So the minimum is here: create a quiz bound to a
 * published bank version, and open one session per section. The scheduling
 * window warning and the live control panel stay in Phase 2.
 */

import { assertOk, supabase } from './client.ts'
import { generateJoinCode, uuidv7 } from '../core/ids.ts'
import type { SessionQuestionSnapshot } from '../core/types.ts'

export interface Quiz {
  id: string
  courseId: string
  title: string
  bankVersionId: string
  scheduledFor: string | null
  countsTowardStandings: boolean
  state: 'planned' | 'in_progress' | 'complete'
  sessions: QuizSession[]
}

export interface QuizSession {
  id: string
  sectionId: string
  sectionName: string
  joinCode: string
  state: string
}

export async function listQuizzes(courseId: string): Promise<Quiz[]> {
  const rows = assertOk(
    await supabase
      .from('quizzes')
      .select(
        'id, course_id, title, bank_version_id, scheduled_for, counts_toward_standings, state, sessions(id, section_id, join_code, state, sections(name))',
      )
      .eq('course_id', courseId)
      .is('deleted_at', null)
      .order('scheduled_for', { ascending: false, nullsFirst: false }),
    'listQuizzes',
  )

  return rows.map((q) => ({
    id: q.id,
    courseId: q.course_id,
    title: q.title,
    bankVersionId: q.bank_version_id,
    scheduledFor: q.scheduled_for,
    countsTowardStandings: q.counts_toward_standings,
    state: q.state,
    sessions: ((q.sessions ?? []) as Array<Record<string, unknown>>)
      .filter((s) => s.deleted_at === undefined || s.deleted_at === null)
      .map((s) => ({
        id: s.id as string,
        sectionId: s.section_id as string,
        sectionName: (s.sections as { name: string } | null)?.name ?? '',
        joinCode: s.join_code as string,
        state: s.state as string,
      }))
      .sort((a, b) => a.sectionName.localeCompare(b.sectionName)),
  }))
}

export async function createQuiz(input: {
  courseId: string
  title: string
  bankVersionId: string
  scheduledFor: string | null
  countsTowardStandings?: boolean
}): Promise<string> {
  const id = uuidv7()
  assertOk(
    await supabase
      .from('quizzes')
      .insert({
        id,
        course_id: input.courseId,
        title: input.title,
        bank_version_id: input.bankVersionId,
        scheduled_for: input.scheduledFor,
        counts_toward_standings: input.countsTowardStandings ?? true,
      })
      .select('id')
      .single(),
    'createQuiz',
  )
  return id
}

export async function setCountsTowardStandings(
  quizId: string,
  counts: boolean,
): Promise<void> {
  // §7.2: excluding a quiz is a quiz-level action affecting all sections at
  // once. Excluding one section's delivery would corrupt the combined
  // comparison, so it is not offered anywhere.
  const { error } = await supabase
    .from('quizzes')
    .update({ counts_toward_standings: counts })
    .eq('id', quizId)
  if (error) throw new Error(`setCountsTowardStandings: ${error.message}`)
}

export interface Preflight {
  ok: boolean
  rosterCount?: number
  questionCount?: number
  problems: string[]
}

export async function preflight(quizId: string, sectionId: string): Promise<Preflight> {
  const { data, error } = await supabase.rpc('session_preflight', {
    p_quiz_id: quizId,
    p_section_id: sectionId,
  })
  if (error) throw new Error(`preflight: ${error.message}`)
  return data as Preflight
}

/**
 * Open a session for one section, freezing the question snapshots at creation
 * (§11) so editing a bank next semester cannot corrupt this semester's
 * analytics. The snapshot deliberately carries no correctness marker.
 */
export async function createSession(input: {
  quizId: string
  sectionId: string
}): Promise<{ sessionId: string; joinCode: string }> {
  const quiz = assertOk(
    await supabase
      .from('quizzes')
      .select('id, bank_version_id')
      .eq('id', input.quizId)
      .single(),
    'createSession.quiz',
  )

  const questions = assertOk(
    await supabase
      .from('questions')
      .select(
        'id, order_index, text_md, time_limit_ms, base_points, question_options(id, order_index, text_md)',
      )
      .eq('bank_version_id', quiz.bank_version_id)
      .order('order_index'),
    'createSession.questions',
  )

  const bank = assertOk(
    await supabase
      .from('bank_versions')
      .select('question_banks(default_time_limit_ms, default_base_points)')
      .eq('id', quiz.bank_version_id)
      .single(),
    'createSession.bankDefaults',
  )
  const defaults = bank.question_banks as unknown as {
    default_time_limit_ms: number
    default_base_points: number
  }

  const sessionId = uuidv7()
  const joinCode = await reserveJoinCode()

  assertOk(
    await supabase
      .from('sessions')
      .insert({
        id: sessionId,
        quiz_id: input.quizId,
        section_id: input.sectionId,
        join_code: joinCode,
        state: 'LOBBY',
      })
      .select('id')
      .single(),
    'createSession',
  )

  const rows = questions.map((q) => {
    const snapshot: SessionQuestionSnapshot = {
      textMd: q.text_md,
      timeLimitMs: q.time_limit_ms ?? defaults.default_time_limit_ms,
      basePoints: q.base_points ?? defaults.default_base_points,
      options: ((q.question_options ?? []) as Array<Record<string, unknown>>)
        .map((o) => ({
          optionId: o.id as string,
          orderIndex: o.order_index as number,
          textMd: o.text_md as string,
        }))
        .sort((a, b) => a.orderIndex - b.orderIndex),
    }
    return {
      session_id: sessionId,
      question_id: q.id,
      order_index: q.order_index,
      snapshot,
    }
  })

  const { error } = await supabase.from('session_questions').insert(rows)
  if (error) throw new Error(`createSession.snapshots: ${error.message}`)

  return { sessionId, joinCode }
}

/**
 * Join codes are read off a projector and typed on a phone, so the alphabet
 * excludes confusable characters (core/ids.ts). Uniqueness is a database
 * constraint; this retries on the rare collision rather than trusting one draw.
 */
async function reserveJoinCode(attempts = 8): Promise<string> {
  for (let i = 0; i < attempts; i++) {
    const code = generateJoinCode()
    const { count } = await supabase
      .from('sessions')
      .select('id', { count: 'exact', head: true })
      .eq('join_code', code)
    if ((count ?? 0) === 0) return code
  }
  throw new Error('reserveJoinCode: could not find an unused code')
}
