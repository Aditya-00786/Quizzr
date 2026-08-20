/**
 * Per-question scoring and per-session results (PRD §6.1–§6.3).
 *
 * This is THE scoring implementation. The live path (advance_session) and every
 * recompute (recompute_standings) both call it, which is the only way a
 * retroactive void can be guaranteed to produce the same numbers as the
 * original delivery (§2.2).
 */

import { byNumberAsc, byNumberDesc, byStringAsc, chain, competitionRank } from './ranking.ts'
import type {
  AnswerRecord,
  ParticipantInput,
  QuestionScoringContext,
  ScoredAnswer,
  ScoringParams,
  SessionMarksConfig,
  SessionResult,
} from './types.ts'

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * §6.1:
 *   elapsed_ms = clamp(server_received_at − question_started_at
 *                      − LATENCY_GRACE_MS − paused_ms, 0, time_limit_ms)
 *
 * Time spent PAUSED is subtracted, so pausing mid-question does not wreck that
 * question's scoring.
 */
export function computeElapsedMs(
  serverReceivedAt: string,
  context: QuestionScoringContext,
  params: ScoringParams,
): number {
  const raw =
    Date.parse(serverReceivedAt) -
    Date.parse(context.questionStartedAt) -
    params.latencyGraceMs -
    context.pausedMs
  return clamp(raw, 0, context.timeLimitMs)
}

/**
 * §6.1:
 *   points_awarded = is_correct
 *                  ? round(base_points × (1 − SPEED_WEIGHT × elapsed / limit))
 *                  : 0
 *
 * A voided question awards nothing (§6.6). isCorrect is still recorded, because
 * it remains a true fact about the answer and voids are reversible — a recompute
 * after un-voiding must be able to restore the original numbers without
 * re-deriving correctness.
 */
export function scoreAnswer(
  answer: AnswerRecord,
  context: QuestionScoringContext,
  params: ScoringParams,
): ScoredAnswer {
  const elapsedMs = computeElapsedMs(answer.serverReceivedAt, context, params)
  const isCorrect = context.correctOptionIds.includes(answer.optionId)

  let pointsAwarded = 0
  if (isCorrect && !context.voided) {
    const decay = 1 - params.speedWeight * (elapsedMs / context.timeLimitMs)
    pointsAwarded = Math.round(context.basePoints * decay)
  }

  return {
    studentId: answer.studentId,
    questionId: answer.questionId,
    optionId: answer.optionId,
    elapsedMs,
    isCorrect,
    pointsAwarded,
  }
}

export function scoreQuestion(
  answers: readonly AnswerRecord[],
  context: QuestionScoringContext,
  params: ScoringParams,
): ScoredAnswer[] {
  return answers
    .filter((a) => a.questionId === context.questionId)
    .map((a) => scoreAnswer(a, context, params))
}

// ---------------------------------------------------------------------------
// §6.2 — per-session results
// ---------------------------------------------------------------------------

export interface SessionAggregateInput {
  participants: readonly ParticipantInput[]
  scored: readonly ScoredAnswer[]
  questions: readonly QuestionScoringContext[]
  marks: SessionMarksConfig
}

/**
 * §6.3:
 *   session_marks = per_quiz_max_marks IS NULL
 *                 ? correct_count
 *                 : round(correct_count / non_voided_question_count × max, 2)
 *
 * Marks ignore speed entirely (test 39). "You got 7 of 10 right" is the number
 * a student can contest, and it ends the conversation.
 */
export function computeSessionMarks(
  correctCount: number,
  nonVoidedQuestionCount: number,
  marks: SessionMarksConfig,
): number | null {
  if (!marks.perQuizMarksEnabled) return null
  if (marks.perQuizMaxMarks === null) return correctCount
  if (nonVoidedQuestionCount === 0) return 0
  const scaled = (correctCount / nonVoidedQuestionCount) * marks.perQuizMaxMarks
  return Math.round(scaled * 100) / 100
}

export function computeSessionResults(input: SessionAggregateInput): SessionResult[] {
  const live = input.questions.filter((q) => !q.voided)
  const liveIds = new Set(live.map((q) => q.questionId))
  const nonVoidedCount = live.length

  const perStudent = new Map<string, { correct: number; points: number; timeMs: number }>()
  for (const p of input.participants) {
    perStudent.set(p.studentId, { correct: 0, points: 0, timeMs: 0 })
  }

  for (const answer of input.scored) {
    // Voided questions contribute nothing to any track (§6.6).
    if (!liveIds.has(answer.questionId)) continue
    const acc = perStudent.get(answer.studentId)
    if (!acc) continue // an answer from someone no longer a participant
    if (answer.isCorrect) {
      acc.correct += 1
      acc.points += answer.pointsAwarded
      // Time accumulates over CORRECT answers only (§6.2). Charging time for a
      // wrong answer would double-penalise it and push students to guess
      // instantly rather than think.
      acc.timeMs += answer.elapsedMs
    }
  }

  const rows = input.participants.map((p) => {
    const acc = perStudent.get(p.studentId)!
    return {
      studentId: p.studentId,
      displayName: p.displayName,
      correctCount: acc.correct,
      totalPoints: acc.points,
      totalTimeMs: acc.timeMs,
      sessionMarks: computeSessionMarks(acc.correct, nonVoidedCount, input.marks),
    }
  })

  // session_rank = total_points ↓ → correct_count ↓ → total_time_ms ↑ (§6.2),
  // with display_name settling presentation order inside a tie (see ranking.ts).
  const ranked = competitionRank(
    rows,
    chain(
      byNumberDesc((r: (typeof rows)[number]) => r.totalPoints),
      byNumberDesc((r: (typeof rows)[number]) => r.correctCount),
      byNumberAsc((r: (typeof rows)[number]) => r.totalTimeMs),
    ),
    byStringAsc((r: (typeof rows)[number]) => r.displayName),
  )

  return ranked.map(({ item, rank }) => ({ ...item, sessionRank: rank }))
}
