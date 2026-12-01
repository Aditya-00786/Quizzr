/**
 * Quizzes and their per-section sessions.
 *
 * §16 puts the quiz schedule in Phase 2, but Phase 1's exit criterion — "a
 * denied student admitted end to end" — needs a join code, and a join code
 * only exists on a session. So the minimum is here: create a quiz bound to a
 * published bank version, and open one session per section. The scheduling
 * window warning and the live control panel stay in Phase 2.
 */

import { assertOk, invokeFunction, supabase, UserError } from './client.ts'
import { uuidv7 } from '../core/ids.ts'

export interface Quiz {
  id: string
  courseId: string
  title: string
  bankVersionId: string
  scheduledFor: string | null
  countsTowardStandings: boolean
  state: 'planned' | 'in_progress' | 'complete'
  /** How many of the pool each section sits. */
  questionCount: number
  /** The gap between questions. Each question's own time is set in the bank. */
  transitionMs: number
  /** The focus rules (see FocusRules). */
  focus: FocusRules
  /** Shown to students before the quiz, under the standard instructions. */
  studentNote: string | null
  /**
   * The time of every question in the pool, so a section's length can be
   * estimated as the settings change (core/quizDuration.ts).
   */
  poolTimesMs: number[]
  /** Questions in the bound version — the pool the draw comes from. */
  poolSize: number
  /**
   * True once a section has STARTED. Settings and manual picks are frozen from
   * then on: changing them would put sections on different papers or counts.
   */
  settingsLocked: boolean
  sessions: QuizSession[]
}

/**
 * Whether a student who leaves the quiz — switches app or tab, or exits full
 * screen — is suspended, and when: away longer than awayLimitMs, or more than
 * maxLeaves times. Applied by the server from Start until the end.
 */
export interface FocusRules {
  enforced: boolean
  awayLimitMs: number
  maxLeaves: number
}

/** A new quiz's rules, and the bounds the server holds them to. */
export const DEFAULT_FOCUS_RULES: FocusRules = { enforced: true, awayLimitMs: 10_000, maxLeaves: 3 }
export const FOCUS_AWAY_LIMIT_SECONDS = { min: 3, max: 120 } as const
export const FOCUS_MAX_LEAVES = { min: 1, max: 20 } as const

export interface QuizSession {
  id: string
  sectionId: string
  sectionName: string
  joinCode: string
  state: string
  /** The time of each question this section was dealt, as frozen in its paper. */
  questionTimesMs: number[]
}

/**
 * The sessions of a quiz that still exist.
 *
 * Deletion is soft (§9.4, so it is auditable and reversible), which means every
 * reader has to exclude deleted rows explicitly. This was previously filtered
 * inline on `deleted_at` — a column the query did not select, so the check was
 * always comparing undefined and always passing.
 */
function liveSessionsOf(quiz: Record<string, unknown>): Array<Record<string, unknown>> {
  return ((quiz.sessions ?? []) as Array<Record<string, unknown>>).filter(
    (s) => s.deleted_at === null,
  )
}

export async function listQuizzes(courseId: string): Promise<Quiz[]> {
  const rows = assertOk(
    await supabase
      .from('quizzes')
      .select(
        'id, course_id, title, bank_version_id, scheduled_for, counts_toward_standings, state, question_count, transition_ms, focus_enforced, focus_away_limit_ms, focus_max_leaves, student_note, sessions(id, section_id, join_code, state, started_at, deleted_at, sections(name), session_questions(time:snapshot->timeLimitMs))',
      )
      .eq('course_id', courseId)
      .is('deleted_at', null)
      .order('scheduled_for', { ascending: false, nullsFirst: false }),
    'listQuizzes',
  )

  // Every pool these quizzes draw from — its size and its questions' times — in
  // one query rather than one per quiz.
  const versionIds = [...new Set(rows.map((q) => q.bank_version_id as string))]
  const timesByVersion = new Map<string, number[]>()
  if (versionIds.length > 0) {
    const pool = assertOk(
      await supabase
        .from('questions')
        .select('bank_version_id, time_limit_ms')
        .in('bank_version_id', versionIds),
      'listQuizzes.pools',
    )
    for (const row of pool) {
      const id = row.bank_version_id as string
      timesByVersion.set(id, [...(timesByVersion.get(id) ?? []), row.time_limit_ms as number])
    }
  }

  return rows.map((q) => ({
    id: q.id,
    courseId: q.course_id,
    title: q.title,
    bankVersionId: q.bank_version_id,
    scheduledFor: q.scheduled_for,
    countsTowardStandings: q.counts_toward_standings,
    state: q.state,
    questionCount: q.question_count,
    transitionMs: q.transition_ms,
    focus: {
      enforced: q.focus_enforced,
      awayLimitMs: q.focus_away_limit_ms,
      maxLeaves: q.focus_max_leaves,
    },
    studentNote: q.student_note ?? null,
    poolTimesMs: timesByVersion.get(q.bank_version_id as string) ?? [],
    poolSize: timesByVersion.get(q.bank_version_id as string)?.length ?? 0,
    // Derived from the live sessions rather than a second round trip. A deleted
    // session must not hold the settings locked, and must not make its section
    // look opened — that combination left a quiz unstartable with no way back.
    settingsLocked: liveSessionsOf(q).some((s) => s.started_at !== null),
    sessions: liveSessionsOf(q)
      .map((s) => ({
        id: s.id as string,
        sectionId: s.section_id as string,
        sectionName: (s.sections as { name: string } | null)?.name ?? '',
        joinCode: s.join_code as string,
        state: s.state as string,
        questionTimesMs: ((s.session_questions ?? []) as Array<{ time: unknown }>).map((q) =>
          Number(q.time ?? 0),
        ),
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
  transitionMs?: number
  focus?: FocusRules
  studentNote?: string | null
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
        ...(input.transitionMs === undefined ? {} : { transition_ms: input.transitionMs }),
        ...(input.focus === undefined
          ? {}
          : {
              focus_enforced: input.focus.enforced,
              focus_away_limit_ms: input.focus.awayLimitMs,
              focus_max_leaves: input.focus.maxLeaves,
            }),
        student_note: input.studentNote?.trim() || null,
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
  const result = await invokeFunction<{
    ok: boolean
    error?: string
    sessionId?: string
    joinCode?: string
    reusedCount?: number
    manual?: boolean
  }>('create_session', { quizId: input.quizId, sectionId: input.sectionId })

  if (!result.ok) {
    throw new UserError(explainDrawError(result.error), result.error)
  }

  return {
    sessionId: result.sessionId!,
    joinCode: result.joinCode!,
    reusedCount: result.reusedCount ?? 0,
    manual: result.manual ?? false,
  }
}

/**
 * Edit the delivery settings, while the quiz is still editable.
 *
 * Returns the sessions whose draws were made under the old settings and are now
 * stale. The caller re-deals them — an unstarted session has delivered nothing,
 * so throwing its paper away costs nothing.
 */
export async function updateQuizSettings(input: {
  quizId: string
  title?: string
  questionCount?: number
  transitionMs?: number
  focus?: FocusRules
  /** A blank note removes it; undefined leaves it as it is. */
  studentNote?: string | null
}): Promise<{ staleSessionIds: string[]; poolSize: number }> {
  const note = input.studentNote === undefined ? undefined : input.studentNote?.trim() || null
  const { data, error } = await supabase.rpc('update_quiz_settings', {
    p_quiz_id: input.quizId,
    p_title: input.title ?? null,
    p_question_count: input.questionCount ?? null,
    // Time is per question now; the quiz's own column is no longer read.
    p_time_limit_ms: null,
    p_transition_ms: input.transitionMs ?? null,
    p_focus_enforced: input.focus?.enforced ?? null,
    p_focus_away_limit_ms: input.focus?.awayLimitMs ?? null,
    p_focus_max_leaves: input.focus?.maxLeaves ?? null,
    p_student_note: note ?? null,
    p_clear_student_note: note === null,
  })
  if (error) throw new Error(`updateQuizSettings: ${error.message}`)

  const result = data as {
    ok: boolean
    error?: string
    staleSessionIds?: string[]
    poolSize?: number
  }
  if (!result.ok) {
    throw new UserError(explainSettingsError(result.error, result.poolSize), result.error)
  }
  return { staleSessionIds: result.staleSessionIds ?? [], poolSize: result.poolSize ?? 0 }
}

function explainSettingsError(code: string | undefined, poolSize?: number): string {
  switch (code) {
    case 'ERR_QUIZ_STARTED':
      return 'A section has already started this quiz, so its settings are locked.'
    case 'ERR_COUNT_EXCEEDS_POOL':
      return `This bank version has only ${poolSize ?? 0} question(s).`
    case 'ERR_FORBIDDEN':
      return 'Changing quiz settings needs course management permission.'
    default:
      return 'Could not save the settings. Try again.'
  }
}

/**
 * The questions an instructor has hand-picked for each section of a quiz.
 *
 * Their INTENT, which is not the same as what was delivered — a section that has
 * been opened has its paper frozen in session_questions regardless of what is
 * changed here afterwards.
 */
export async function listManualPicks(quizId: string): Promise<Map<string, string[]>> {
  const rows = assertOk(
    await supabase
      .from('quiz_section_questions')
      .select('section_id, question_id')
      .eq('quiz_id', quizId),
    'listManualPicks',
  )

  const bySection = new Map<string, string[]>()
  for (const row of rows) {
    const sectionId = row.section_id as string
    const list = bySection.get(sectionId)
    if (list) list.push(row.question_id as string)
    else bySection.set(sectionId, [row.question_id as string])
  }
  return bySection
}

/**
 * Replaces one section's hand-picked questions. An empty list clears them, which
 * returns that section to the random draw.
 */
export async function setManualPicks(input: {
  quizId: string
  sectionId: string
  questionIds: readonly string[]
}): Promise<void> {
  const cleared = await supabase
    .from('quiz_section_questions')
    .delete()
    .eq('quiz_id', input.quizId)
    .eq('section_id', input.sectionId)
  if (cleared.error) throw new Error(`setManualPicks.clear: ${cleared.error.message}`)

  if (input.questionIds.length === 0) return

  const written = await supabase.from('quiz_section_questions').insert(
    input.questionIds.map((questionId) => ({
      quiz_id: input.quizId,
      section_id: input.sectionId,
      question_id: questionId,
    })),
  )
  if (written.error) throw new Error(`setManualPicks: ${written.error.message}`)
}

/** The pool a quiz draws from, for the manual picker. */
export async function listPoolQuestions(
  bankVersionId: string,
): Promise<Array<{ id: string; orderIndex: number; textMd: string }>> {
  const rows = assertOk(
    await supabase
      .from('questions')
      .select('id, order_index, text_md')
      .eq('bank_version_id', bankVersionId)
      .order('order_index'),
    'listPoolQuestions',
  )
  return rows.map((r) => ({
    id: r.id as string,
    orderIndex: r.order_index as number,
    textMd: r.text_md as string,
  }))
}

/** Re-deals a section that has not started yet, after a settings change. */
export async function redrawSession(sessionId: string): Promise<void> {
  const result = await invokeFunction<{ ok: boolean; error?: string }>('create_session', {
    sessionId,
  })
  if (!result.ok) {
    throw new UserError(explainDrawError(result.error), result.error)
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
    case 'ERR_SECTION_ALREADY_OPEN':
      return 'This section already has a live session for this quiz.'
    case 'ERR_SESSION_STARTED':
      return 'This section has already started the quiz, so its questions cannot change.'
    case 'ERR_NO_JOIN_CODE':
      return 'Could not find an unused join code. Try again.'
    default:
      return 'Could not open this section. Try again.'
  }
}

