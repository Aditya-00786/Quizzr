/**
 * Session scoring, shared by advance_session and void_question (PRD §2.2, §6.6).
 *
 * This module exists because of one sentence in §2.2: "Exactly one scoring
 * implementation exists; both the live path and every recompute go through it."
 * A void that recomputed with its own copy of the aggregation would eventually
 * disagree with the original delivery, and the disagreement would surface as a
 * student's mark changing for no visible reason.
 *
 * Everything here is I/O plus a call into core/. No arithmetic lives in this
 * file that core/ does not own.
 */

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { computeSessionResults, scoreQuestion } from '../../../src/core/scoring.ts'
import type {
  AnswerRecord,
  ParticipantInput,
  QuestionScoringContext,
  ScoredAnswer,
  ScoringParams,
  SessionQuestionSnapshot,
} from '../../../src/core/types.ts'

export interface SessionQuestionRow {
  question_id: string
  order_index: number
  snapshot: SessionQuestionSnapshot
  voided_at: string | null
  /** NULL until the question is actually opened to the room. */
  started_at: string | null
}

export async function loadSessionQuestions(
  service: SupabaseClient,
  sessionId: string,
): Promise<SessionQuestionRow[]> {
  const { data, error } = await service
    .from('session_questions')
    .select('question_id, order_index, snapshot, voided_at, started_at')
    .eq('session_id', sessionId)
    .order('order_index')
  if (error) throw new Error(`loadSessionQuestions: ${error.message}`)
  return (data ?? []) as SessionQuestionRow[]
}

export async function scoringParamsForQuiz(
  service: SupabaseClient,
  quizId: string,
): Promise<ScoringParams> {
  const { data } = await service
    .from('quizzes')
    .select('bank_versions(question_banks(speed_weight, latency_grace_ms))')
    .eq('id', quizId)
    .maybeSingle()

  const version = data?.bank_versions as unknown as
    | { question_banks: { speed_weight: number; latency_grace_ms: number } }
    | undefined
  if (!version?.question_banks) {
    throw new Error('scoringParamsForQuiz: could not read the bank parameters')
  }
  return {
    speedWeight: Number(version.question_banks.speed_weight),
    latencyGraceMs: version.question_banks.latency_grace_ms,
  }
}

/**
 * §6.1 — correctness and points are written on close, never at submit time.
 *
 * Called with the timing the question was actually delivered under, which for a
 * recompute comes from session_questions rather than the live session row: the
 * session may be on question 7 by the time question 3 is voided.
 */
export async function scoreOneQuestion(
  service: SupabaseClient,
  sessionId: string,
  question: SessionQuestionRow,
  timing: { questionStartedAt: string; pausedMs: number },
  params: ScoringParams,
): Promise<number> {
  const correct = await service
    .from('question_options')
    .select('id')
    .eq('question_id', question.question_id)
    .eq('is_correct', true)
  if (correct.error) throw new Error(`scoreOneQuestion.correct: ${correct.error.message}`)

  const answers = await service
    .from('answers')
    .select('id, student_id, option_id, server_received_at')
    .eq('session_id', sessionId)
    .eq('question_id', question.question_id)
  if (answers.error) throw new Error(`scoreOneQuestion.answers: ${answers.error.message}`)

  const context: QuestionScoringContext = {
    questionId: question.question_id,
    correctOptionIds: (correct.data ?? []).map((o) => o.id as string),
    basePoints: question.snapshot.basePoints,
    timeLimitMs: question.snapshot.timeLimitMs,
    questionStartedAt: timing.questionStartedAt,
    pausedMs: timing.pausedMs,
    voided: question.voided_at !== null,
  }

  const records: AnswerRecord[] = (answers.data ?? []).map((a) => ({
    studentId: a.student_id as string,
    questionId: question.question_id,
    optionId: a.option_id as string,
    serverReceivedAt: a.server_received_at as string,
  }))

  const scored = scoreQuestion(records, context, params)
  const byStudent = new Map(scored.map((s) => [s.studentId, s]))
  const scoredAt = new Date().toISOString()

  for (const answer of answers.data ?? []) {
    const s = byStudent.get(answer.student_id as string)
    if (!s) continue
    const written = await service
      .from('answers')
      .update({
        elapsed_ms: s.elapsedMs,
        is_correct: s.isCorrect,
        points_awarded: s.pointsAwarded,
        scored_at: scoredAt,
      })
      .eq('id', answer.id as string)
    if (written.error) throw new Error(`scoreOneQuestion.write: ${written.error.message}`)
  }

  return scored.length
}

export interface RevealPayload {
  questionId: string
  /**
   * The question itself, for the stats screen.
   *
   * Students are not sent this while the question is open — they read it off the
   * projector, so that a shared join code alone is not enough to sit the quiz
   * (see the get_active_question migration). Once the question has closed the
   * reason is gone, and withholding it would only leave the student looking at
   * a distribution over a question they can no longer see.
   */
  textMd: string
  /**
   * The options, in canonical order, so the reveal can name them.
   *
   * Copied from the frozen snapshot rather than left for the client to supply.
   * The phone only holds the question text while the question is ACTIVE, so
   * after a reload it had nothing to label the distribution with and fell back
   * to bare letters — on a per-student shuffled order, where a letter is not
   * even a shared reference. Carrying the text here also means the labels come
   * from the same snapshot that was delivered, not from the live bank, so an
   * edit after delivery cannot change what the reveal says was asked.
   *
   * No correctness marker: that stays in correctOptionIds, which is the one
   * field §5.5 permits and only after the question closes.
   */
  options: Array<{ optionId: string; orderIndex: number; textMd: string }>
  correctOptionIds: string[]
  distribution: Record<string, number>
  answered: number
  participants: number
  voided: boolean
  /**
   * The author's explanation, if there is one. It gives the answer away, so it
   * travels here and nowhere earlier: this payload is written only once the
   * question has closed, and cleared when the next one opens. The phones show
   * it under the room's answers; the projector reads it from the snapshot.
   */
  explanationMd: string | null
}

/**
 * §5.5 — the only write that ever exposes correctness, and only after the
 * question closes. No individual student is ever named in it.
 */
export async function buildRevealPayload(
  service: SupabaseClient,
  sessionId: string,
  question: SessionQuestionRow,
): Promise<RevealPayload> {
  const correct = await service
    .from('question_options')
    .select('id')
    .eq('question_id', question.question_id)
    .eq('is_correct', true)

  const answers = await service
    .from('answers')
    .select('option_id')
    .eq('session_id', sessionId)
    .eq('question_id', question.question_id)

  const distribution: Record<string, number> = {}
  for (const option of question.snapshot.options) distribution[option.optionId] = 0
  for (const a of answers.data ?? []) {
    const id = a.option_id as string
    distribution[id] = (distribution[id] ?? 0) + 1
  }

  const participants = await service
    .from('session_participants')
    .select('student_id', { count: 'exact', head: true })
    .eq('session_id', sessionId)

  return {
    questionId: question.question_id,
    textMd: question.snapshot.textMd,
    options: [...question.snapshot.options]
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .map((o) => ({ optionId: o.optionId, orderIndex: o.orderIndex, textMd: o.textMd })),
    correctOptionIds: (correct.data ?? []).map((o) => o.id as string),
    distribution,
    answered: (answers.data ?? []).length,
    participants: participants.count ?? 0,
    voided: question.voided_at !== null,
    explanationMd: question.snapshot.explanationMd ?? null,
  }
}

/**
 * §6.2 — per-session results and rank.
 *
 * The denominator is the questions actually DELIVERED and not voided. §6.3 says
 * "non_voided_question_count" without saying delivered, but a session ended
 * early would otherwise mark students out of questions nobody was asked, and a
 * void has to leave the denominator too (§6.6).
 */
export async function rankSession(
  service: SupabaseClient,
  sessionId: string,
): Promise<number> {
  const questions = await loadSessionQuestions(service, sessionId)

  const participants = await service
    .from('session_participants')
    .select('student_id, display_name, suspended_at')
    .eq('session_id', sessionId)
  if (participants.error) throw new Error(`rankSession.participants: ${participants.error.message}`)

  // A suspended student's quiz does not count: they are not ranked, and hold
  // no result, so every board skips them and the standings see a missed quiz.
  // Their answers are untouched — reinstating them and ranking again counts
  // every one (reinstate_student).
  const counted = (participants.data ?? []).filter((p) => p.suspended_at === null)
  const suspended = (participants.data ?? []).filter((p) => p.suspended_at !== null)

  const answers = await service
    .from('answers')
    .select('student_id, question_id, option_id, elapsed_ms, is_correct, points_awarded')
    .eq('session_id', sessionId)
    .not('scored_at', 'is', null)
  if (answers.error) throw new Error(`rankSession.answers: ${answers.error.message}`)

  const session = await service
    .from('sessions')
    .select('quizzes(course_id)')
    .eq('id', sessionId)
    .single()
  const course = session.data?.quizzes as unknown as { course_id: string }

  const settings = await service
    .from('course_settings')
    .select('per_quiz_marks_enabled, per_quiz_max_marks')
    .eq('course_id', course.course_id)
    .maybeSingle()

  const scored: ScoredAnswer[] = (answers.data ?? []).map((a) => ({
    studentId: a.student_id as string,
    questionId: a.question_id as string,
    optionId: a.option_id as string,
    elapsedMs: (a.elapsed_ms ?? 0) as number,
    isCorrect: (a.is_correct ?? false) as boolean,
    pointsAwarded: (a.points_awarded ?? 0) as number,
  }))

  const delivered = questions.filter((q) => q.started_at !== null)
  const contexts: QuestionScoringContext[] = delivered.map((q) => ({
    questionId: q.question_id,
    correctOptionIds: [],
    basePoints: q.snapshot.basePoints,
    timeLimitMs: q.snapshot.timeLimitMs,
    questionStartedAt: new Date(0).toISOString(),
    pausedMs: 0,
    // The only field the aggregation reads: a voided question contributes
    // nothing to any track and leaves the denominator (§6.6).
    voided: q.voided_at !== null,
  }))

  const inputs: ParticipantInput[] = counted.map((p) => ({
    studentId: p.student_id as string,
    displayName: p.display_name as string,
  }))

  const results = computeSessionResults({
    participants: inputs,
    scored,
    questions: contexts,
    marks: {
      perQuizMarksEnabled: (settings.data?.per_quiz_marks_enabled ?? true) as boolean,
      perQuizMaxMarks: (settings.data?.per_quiz_max_marks ?? null) as number | null,
    },
  })

  for (const r of results) {
    const written = await service
      .from('session_participants')
      .update({
        correct_count: r.correctCount,
        total_points: r.totalPoints,
        total_time_ms: r.totalTimeMs,
        session_rank: r.sessionRank,
        session_marks: r.sessionMarks,
      })
      .eq('session_id', sessionId)
      .eq('student_id', r.studentId)
    if (written.error) throw new Error(`rankSession.write: ${written.error.message}`)
  }

  for (const p of suspended) {
    const cleared = await service
      .from('session_participants')
      .update({
        correct_count: 0,
        total_points: 0,
        total_time_ms: 0,
        session_rank: null,
        session_marks: null,
      })
      .eq('session_id', sessionId)
      .eq('student_id', p.student_id as string)
    if (cleared.error) throw new Error(`rankSession.suspended: ${cleared.error.message}`)
  }

  return results.length
}
