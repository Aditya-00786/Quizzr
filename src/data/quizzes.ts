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
import { uuidv7 } from '../core/ids.ts'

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
  /** How many of the pool each section sits. Defaults to the whole pool. */
  questionCount?: number
  timeLimitMs?: number
  transitionMs?: number
}): Promise<string> {
  const id = uuidv7()

  // Defaulting to the whole pool reproduces the pre-pool behaviour, so a quiz
  // created without choosing a count still delivers a complete paper rather
  // than failing a NOT NULL constraint.
  const { count: poolSize } = await supabase
    .from('questions')
    .select('id', { count: 'exact', head: true })
    .eq('bank_version_id', input.bankVersionId)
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
        question_count: input.questionCount ?? Math.max(1, poolSize ?? 1),
        ...(input.timeLimitMs === undefined ? {} : { time_limit_ms: input.timeLimitMs }),
        ...(input.transitionMs === undefined ? {} : { transition_ms: input.transitionMs }),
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
}): Promise<{ sessionId: string; joinCode: string; reusedCount: number; manual: boolean }> {
  // Server-side now. The draw decides which questions this section sits, and a
  // browser making that choice could not support the claim that it was random —
  // see supabase/functions/create_session. It also has to read what every other
  // section of this quiz was already given, which students cannot see.
  const { data, error } = await supabase.functions.invoke('create_session', {
    body: { quizId: input.quizId, sectionId: input.sectionId },
  })
  if (error) throw new Error(`createSession: ${error.message}`)

  const result = data as {
    ok: boolean
    error?: string
    sessionId?: string
    joinCode?: string
    reusedCount?: number
    manual?: boolean
  }
  if (!result.ok) {
    throw Object.assign(new Error(explainDrawError(result.error)), { code: result.error })
  }

  return {
    sessionId: result.sessionId!,
    joinCode: result.joinCode!,
    reusedCount: result.reusedCount ?? 0,
    manual: result.manual ?? false,
  }
}

/** Re-deals a section that has not started yet, after a settings change. */
export async function redrawSession(sessionId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('create_session', {
    body: { sessionId },
  })
  if (error) throw new Error(`redrawSession: ${error.message}`)
  const result = data as { ok: boolean; error?: string }
  if (!result.ok) {
    throw Object.assign(new Error(explainDrawError(result.error)), { code: result.error })
  }
}

function explainDrawError(code: string | undefined): string {
  switch (code) {
    case 'ERR_COUNT_EXCEEDS_POOL':
      return 'This quiz asks for more questions than its bank version contains.'
    case 'ERR_MANUAL_WRONG_COUNT':
      return "The questions picked for this section do not match the quiz's question count."
    case 'ERR_MANUAL_NOT_IN_POOL':
      return 'A question picked for this section is not in the bound bank version.'
    case 'ERR_SESSION_STARTED':
      return 'This section has already started the quiz, so its questions cannot change.'
    case 'ERR_NO_JOIN_CODE':
      return 'Could not find an unused join code. Try again.'
    default:
      return `Could not open this section (${code ?? 'unknown error'}).`
  }
}

