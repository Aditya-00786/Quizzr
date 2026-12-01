/**
 * Course standings, publication, deletion and exports (PRD §6.4, §6.5, §7.4,
 * §9.6, §10).
 *
 * Every computation goes through the recompute_standings Edge Function over
 * core/. Nothing in this file adds up a number — if it did, the client and the
 * materialised standing would eventually disagree, and the student would be told
 * two different things by two screens.
 */

import { supabase } from './client.ts'

export interface StandingsRow {
  studentId: string
  displayName: string
  quizzesEligible: number
  quizzesAttended: number
  quizzesDropped: number
  droppedQuizIds: string[]
  droppedQuizzes: Array<{ quizId: string; title: string }>
  cumCorrect: number
  cumPoints: number
  meanRank: number | null
  standing: number
  accuracyOnlyRank: number
  cutoffFlag: 'above' | 'near_above' | 'near_below' | null
  /** The primary and shadow rankings disagree for this student (§6.5). */
  shadowDisagrees: boolean
}

export interface StandingsView {
  ok: boolean
  rows: StandingsRow[]
  cutoffTopN: number | null
  dropLowestN: number
  standingsVisibility: 'live' | 'on_publish'
  dropWarning: string | null
  eligibility: Array<{ quizId: string; eligible: boolean; reason?: string; title: string | null }>
  lastPublished: { id: string; publishedAt: string } | null
  error?: string
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('recompute_standings', { body })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try {
        return (await context.json()) as T
      } catch {
        /* fall through */
      }
    }
    throw new Error(`recompute_standings: ${error.message}`)
  }
  return data as T
}

export async function readStandings(
  courseId: string,
  audience: 'staff' | 'student' = 'staff',
): Promise<StandingsView> {
  return await invoke<StandingsView>({ action: 'read', courseId, audience })
}

export interface RecomputeResult {
  ok: boolean
  students?: number
  eligibleQuizzes?: number
  excludedQuizzes?: Array<{ quizId: string; reason?: string }>
  dropWarning?: string | null
  error?: string
}

export async function recomputeStandings(courseId: string): Promise<RecomputeResult> {
  return await invoke<RecomputeResult>({ action: 'recompute', courseId })
}

export interface PublishResult {
  ok: boolean
  snapshotId?: string
  publishedAt?: string
  students?: number
  heldBackQuizzes?: number
  error?: string
  message?: string
}

/**
 * §7.4 — publishing writes an immutable snapshot, not a flag. Re-publishing
 * creates a new one with its own timestamp, and the change is visible to
 * students.
 */
export async function publishStandings(courseId: string): Promise<PublishResult> {
  return await invoke<PublishResult>({ action: 'publish', courseId })
}

// ---------------------------------------------------------------------------
// Deletion (§10)
// ---------------------------------------------------------------------------

export interface DeleteImpact {
  ok: boolean
  studentsShifted?: number
  studentsCrossingCutoff?: number
  cutoffTopN?: number | null
  leavesQuizIncomplete?: boolean
  eligibleQuizzesAfter?: number
  error?: string
  message?: string
}

async function invokeDelete<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('delete_entity', { body })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try {
        return (await context.json()) as T
      } catch {
        /* fall through */
      }
    }
    throw new Error(`delete_entity: ${error.message}`)
  }
  return data as T
}

/** Test 46 — the numbers a confirmation dialog must show before committing. */
export async function previewDeletion(input: {
  target: 'session' | 'quiz' | 'course'
  id: string
}): Promise<DeleteImpact> {
  return await invokeDelete<DeleteImpact>({ action: 'preview', ...input })
}

export interface DeleteResult {
  ok: boolean
  deletedAt?: string
  recomputedStudents?: number
  recoverableUntil?: string
  error?: string
  message?: string
}

export async function softDelete(input: {
  target: 'session' | 'quiz' | 'course'
  id: string
  reason: string
  typedConfirmation?: string
}): Promise<DeleteResult> {
  return await invokeDelete<DeleteResult>({ action: 'delete', ...input })
}

export async function restoreDeleted(input: {
  target: 'session' | 'quiz' | 'course'
  id: string
}): Promise<DeleteResult> {
  return await invokeDelete<DeleteResult>({ action: 'restore', ...input })
}

// ---------------------------------------------------------------------------
// Section analytics (§7.3) — the leak signal
// ---------------------------------------------------------------------------

export interface SectionAnalytics {
  sectionId: string
  sectionName: string
  sessionId: string
  state: string
  startedAt: string | null
  endedAt: string | null
  rosterCount: number
  participants: number
  questionsCounted: number
  correctAnswers: number
  possibleAnswers: number
  accuracyPct: number | null
}

export async function getSectionAnalytics(quizId: string): Promise<SectionAnalytics[]> {
  const { data, error } = await supabase.rpc('quiz_section_analytics', { p_quiz_id: quizId })
  if (error) throw new Error(`getSectionAnalytics: ${error.message}`)

  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    sectionId: r.section_id as string,
    sectionName: r.section_name as string,
    sessionId: r.session_id as string,
    state: r.state as string,
    startedAt: r.started_at as string | null,
    endedAt: r.ended_at as string | null,
    rosterCount: r.roster_count as number,
    participants: r.participants as number,
    questionsCounted: r.questions_counted as number,
    correctAnswers: r.correct_answers as number,
    possibleAnswers: r.possible_answers as number,
    accuracyPct: r.accuracy_pct === null ? null : Number(r.accuracy_pct),
  }))
}

// ---------------------------------------------------------------------------
// Student's own history (§8.5)
// ---------------------------------------------------------------------------

export interface MyHistory {
  ok: boolean
  error?: string
  standingsVisible: boolean
  standingsVisibility: 'live' | 'on_publish'
  publishedAt: string | null
  dropLowestN: number
  cutoffTopN: number | null
  perQuizMarksEnabled: boolean
  quizzes: Array<{
    quiz_id: string
    title: string
    scheduled_for: string | null
    counts_toward_standings: boolean
    correct_count: number
    total_points: number
    session_rank: number | null
    session_marks: number | null
    /** Suspended for leaving the quiz, so it does not count for them. */
    suspended: boolean
    questions_counted: number
    questions_voided: number
    dropped: boolean
  }>
  standing: {
    cumCorrect: number
    cumPoints: number
    standing: number
    accuracyOnlyRank: number
    quizzesEligible: number
    quizzesAttended: number
    quizzesDropped: number
    droppedQuizIds: string[]
    meanRank: number | null
  } | null
}

export async function getMyHistory(courseId: string): Promise<MyHistory> {
  const { data, error } = await supabase.rpc('my_course_history', { p_course_id: courseId })
  if (error) throw new Error(`getMyHistory: ${error.message}`)
  return data as MyHistory
}

export interface StandingsBoard {
  ok: boolean
  visible: boolean
  provisional?: boolean
  publishedAt?: string | null
  top: Array<{ standing: number; displayName: string; cumCorrect: number; cumPoints: number }>
}

export async function getStandingsBoard(courseId: string): Promise<StandingsBoard> {
  const { data, error } = await supabase.rpc('get_standings_board', { p_course_id: courseId })
  if (error) throw new Error(`getStandingsBoard: ${error.message}`)
  return data as StandingsBoard
}

// ---------------------------------------------------------------------------
// A student's breakdown of one quiz (§8.5)
// ---------------------------------------------------------------------------

export interface QuizReview {
  ok: boolean
  /** ERR_NOT_PUBLISHED until standings are visible; ERR_NOT_SAT for a quiz they missed. */
  error?: 'ERR_NOT_FOUND' | 'ERR_NOT_ENROLLED' | 'ERR_NOT_PUBLISHED' | 'ERR_NOT_SAT'
  quizTitle: string
  sectionName: string
  endedAt: string | null
  /** The student's roster id, for lettering options in the order they saw them. */
  studentId: string
  /** Suspended for leaving the quiz: it does not count for them. */
  suspended: boolean
  correct: number
  /** Questions asked and not voided: what the score is out of. */
  delivered: number
  rank: number | null
  sectionSize: number
  questions: Array<{
    questionId: string
    index: number
    textMd: string
    /** The author's explanation, if they wrote one; released with the breakdown. */
    explanationMd: string | null
    voided: boolean
    options: Array<{ optionId: string; textMd: string; isCorrect: boolean }>
    /** null when the student did not answer. */
    myOptionId: string | null
    myCorrect: boolean | null
  }>
}

export async function getQuizReview(quizId: string): Promise<QuizReview> {
  const { data, error } = await supabase.rpc('my_quiz_review', { p_quiz_id: quizId })
  if (error) throw new Error(`getQuizReview: ${error.message}`)
  return data as QuizReview
}
