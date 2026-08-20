/**
 * Drop-lowest and the cumulative standing (PRD §6.4 steps 2 and 3).
 *
 * THE bug to avoid, called out in the PRD as "the single easiest bug to ship
 * here": summing points across all quizzes while dropping only from the correct
 * count. That would let a dropped quiz keep influencing the ranking through the
 * points tiebreak. EVERY level — cum_correct, cum_points, mean_rank — is
 * computed over retained slots only. Test 35 exists for exactly this.
 */

import { byNumberAsc, byNumberDesc, byStringAsc, chain, competitionRank } from './ranking.ts'
import type { QuizSlot, StandingRow, StandingsConfig, StudentInput } from './types.ts'

export interface DropResult {
  retained: QuizSlot[]
  dropped: QuizSlot[]
}

export type DropLowestValidation =
  | { ok: true }
  | { ok: false; error: 'ERR_DROP_EXCEEDS_QUIZ_COUNT'; eligibleCount: number }

/**
 * §6.4: drop_lowest_n is "capped below the total quiz count with a warning"
 * (test 38). Dropping every quiz would leave an empty denominator and a
 * standing computed over nothing.
 */
export function validateDropLowestN(
  dropLowestN: number,
  eligibleQuizCount: number,
): DropLowestValidation {
  if (dropLowestN < 0) {
    return { ok: false, error: 'ERR_DROP_EXCEEDS_QUIZ_COUNT', eligibleCount: eligibleQuizCount }
  }
  if (eligibleQuizCount > 0 && dropLowestN >= eligibleQuizCount) {
    return { ok: false, error: 'ERR_DROP_EXCEEDS_QUIZ_COUNT', eligibleCount: eligibleQuizCount }
  }
  return { ok: true }
}

/**
 * §6.4 step 2 — order each student's slots by
 * (correct_count ↑, total_points ↑, quiz_date ↑) and drop the first N.
 * Deterministic, applied per student independently (test 37).
 *
 * Because zeros sort lowest, this is in practice an absence-tolerance dial: it
 * consumes missed quizzes before bad performances. The UI labels it that way.
 */
export function applyDropLowest(slots: readonly QuizSlot[], dropLowestN: number): DropResult {
  const order = chain(
    byNumberAsc((s: QuizSlot) => s.correctCount),
    byNumberAsc((s: QuizSlot) => s.totalPoints),
    byNumberAsc((s: QuizSlot) => Date.parse(s.quizDate)),
    // Final tiebreak on quiz id, so two slots identical in every scored respect
    // still drop in the same order on every recompute.
    byStringAsc((s: QuizSlot) => s.quizId),
  )

  const sorted = [...slots].sort(order)
  const n = Math.max(0, Math.min(dropLowestN, sorted.length))
  return { dropped: sorted.slice(0, n), retained: sorted.slice(n) }
}

export interface StandingsInput {
  students: readonly StudentInput[]
  slotsByStudent: ReadonlyMap<string, QuizSlot[]>
  config: StandingsConfig
}

/**
 * §6.4 step 3:
 *   cum_correct = Σ correct_count   over retained slots
 *   cum_points  = Σ total_points    over retained slots
 *   mean_rank   = avg(session_rank) over retained slots
 *   standing    = cum_correct ↓ → cum_points ↓ → mean_rank ↑
 */
export function computeStandings(input: StandingsInput): StandingRow[] {
  const rows = input.students.map((student) => {
    const slots = input.slotsByStudent.get(student.studentId) ?? []
    const { retained, dropped } = applyDropLowest(slots, input.config.dropLowestN)

    const cumCorrect = retained.reduce((sum, s) => sum + s.correctCount, 0)
    const cumPoints = retained.reduce((sum, s) => sum + s.totalPoints, 0)
    const meanRank =
      retained.length > 0
        ? retained.reduce((sum, s) => sum + s.sessionRank, 0) / retained.length
        : null

    return {
      studentId: student.studentId,
      displayName: student.displayName,
      quizzesEligible: slots.length,
      quizzesAttended: slots.filter((s) => !s.absent).length,
      quizzesDropped: dropped.length,
      droppedQuizIds: dropped.map((s) => s.quizId),
      cumCorrect,
      cumPoints,
      meanRank,
    }
  })

  type Row = (typeof rows)[number]
  // A student with no retained slots has no mean rank; sort them last rather
  // than treating a missing rank as a good one.
  const meanRankKey = (r: Row) => r.meanRank ?? Number.POSITIVE_INFINITY

  const ranked = competitionRank(
    rows,
    chain(
      byNumberDesc((r: Row) => r.cumCorrect),
      byNumberDesc((r: Row) => r.cumPoints),
      byNumberAsc(meanRankKey),
    ),
    byStringAsc((r: Row) => r.displayName),
  )

  // §6.5 — the accuracy-only shadow ranking, on the same retained slots but
  // ignoring speed entirely. If the cutoff is identical under both, award with
  // confidence; if it differs, you can see exactly who is affected.
  const accuracyRanked = competitionRank(
    rows,
    byNumberDesc((r: Row) => r.cumCorrect),
    byStringAsc((r: Row) => r.displayName),
  )
  const accuracyRankByStudent = new Map(
    accuracyRanked.map(({ item, rank }) => [item.studentId, rank]),
  )

  return ranked.map(({ item, rank }) => ({
    ...item,
    standing: rank,
    accuracyOnlyRank: accuracyRankByStudent.get(item.studentId)!,
  }))
}

/**
 * §6.5 — near-boundary flagging. Students within `margin` places of the cutoff
 * are highlighted, so an effectively-tied pair either side of the line is not
 * invisible to the instructor awarding the marks.
 */
export function flagNearCutoff(
  rows: readonly StandingRow[],
  cutoffTopN: number | null,
  margin = 2,
): Map<string, 'above' | 'near_above' | 'near_below'> {
  const flags = new Map<string, 'above' | 'near_above' | 'near_below'>()
  if (cutoffTopN === null || cutoffTopN <= 0) return flags

  for (const row of rows) {
    if (row.standing <= cutoffTopN) {
      flags.set(
        row.studentId,
        row.standing > cutoffTopN - margin ? 'near_above' : 'above',
      )
    } else if (row.standing <= cutoffTopN + margin) {
      flags.set(row.studentId, 'near_below')
    }
  }

  return flags
}
