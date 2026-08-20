/**
 * Acceptance tests 35, 37 and 38 — and test 35 is the one the PRD singles out:
 * "Standings compute all four levels over retained slots only — a dropped quiz
 * must not influence the points or mean-rank tiebreak."
 */

import { describe, expect, it } from 'vitest'
import { applyDropLowest, computeStandings, flagNearCutoff, validateDropLowestN } from '@core/standings.ts'
import type { QuizSlot, StudentInput } from '@core/types.ts'

function slot(
  quizId: string,
  correctCount: number,
  totalPoints: number,
  sessionRank: number,
  quizDate = '2026-08-10T09:00:00.000Z',
): QuizSlot {
  return {
    quizId,
    quizDate,
    sessionId: `ses-${quizId}`,
    correctCount,
    totalPoints,
    totalTimeMs: 1000,
    sessionRank,
    absent: correctCount === 0 && totalPoints === 0,
  }
}

const alice: StudentInput = { studentId: 'a', displayName: 'Alice B.', sectionHistory: [] }
const bob: StudentInput = { studentId: 'b', displayName: 'Bob C.', sectionHistory: [] }

describe('validateDropLowestN (test 38)', () => {
  it('rejects a drop count at or above the eligible quiz count', () => {
    expect(validateDropLowestN(4, 4)).toMatchObject({ error: 'ERR_DROP_EXCEEDS_QUIZ_COUNT' })
    expect(validateDropLowestN(5, 4)).toMatchObject({ error: 'ERR_DROP_EXCEEDS_QUIZ_COUNT' })
  })

  it('accepts a drop count below it', () => {
    expect(validateDropLowestN(3, 4)).toEqual({ ok: true })
    expect(validateDropLowestN(0, 4)).toEqual({ ok: true })
  })
})

describe('applyDropLowest (§6.4 step 2, test 37)', () => {
  it('drops zeros first, which is what makes it an absence-tolerance dial', () => {
    const { dropped, retained } = applyDropLowest(
      [slot('q1', 8, 7000, 1), slot('q2', 0, 0, 40), slot('q3', 3, 2000, 20)],
      1,
    )
    expect(dropped.map((s) => s.quizId)).toEqual(['q2'])
    expect(retained.map((s) => s.quizId).sort()).toEqual(['q1', 'q3'])
  })

  it('is deterministic when several slots tie as lowest', () => {
    // Same correct count and points; the earlier quiz date breaks the tie.
    const slots = [
      slot('late', 2, 1500, 10, '2026-09-01T09:00:00.000Z'),
      slot('early', 2, 1500, 12, '2026-08-01T09:00:00.000Z'),
      slot('best', 9, 8000, 1),
    ]
    for (let i = 0; i < 5; i++) {
      expect(applyDropLowest(slots, 1).dropped.map((s) => s.quizId)).toEqual(['early'])
    }
  })

  it('never drops more slots than exist', () => {
    expect(applyDropLowest([slot('q1', 1, 100, 1)], 5).retained).toHaveLength(0)
  })
})

describe('computeStandings (§6.4 step 3, test 35)', () => {
  it('computes cum_correct, cum_points AND mean_rank over retained slots only', () => {
    // Alice's dropped quiz carries a big points total. If cum_points were summed
    // over all slots while only cum_correct dropped, that dropped quiz would
    // still decide the tiebreak — the single easiest bug to ship here.
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 5, 4000, 2), slot('q2', 0, 0, 30)]],
      ['b', [slot('q1', 5, 3000, 4), slot('q2', 0, 0, 30)]],
    ])

    const rows = computeStandings({
      students: [alice, bob],
      slotsByStudent: slots,
      config: { dropLowestN: 1, audience: 'staff' },
    })

    const a = rows.find((r) => r.studentId === 'a')!
    expect(a.cumCorrect).toBe(5)
    expect(a.cumPoints).toBe(4000) // not 4000 + 0 from a retained zero
    expect(a.meanRank).toBe(2) // not the mean of 2 and 30
    expect(a.quizzesDropped).toBe(1)
    expect(a.droppedQuizIds).toEqual(['q2'])
  })

  it('leaves a dropped quiz unable to influence the points tiebreak', () => {
    // Both students: 5 correct retained. Alice's DROPPED quiz has more points
    // than Bob's dropped quiz, but Bob's RETAINED quiz has more points, so Bob
    // must win.
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 5, 3000, 5), slot('q2', 1, 9000, 1)]],
      ['b', [slot('q1', 5, 4000, 3), slot('q2', 1, 100, 40)]],
    ])

    const rows = computeStandings({
      students: [alice, bob],
      slotsByStudent: slots,
      config: { dropLowestN: 1, audience: 'staff' },
    })

    expect(rows.map((r) => r.studentId)).toEqual(['b', 'a'])
    expect(rows[0]!.cumPoints).toBe(4000)
  })

  it('ranks by correct count first, then points, then mean rank', () => {
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 9, 100, 30)]], // most correct, fewest points
      ['b', [slot('q1', 8, 9000, 1)]],
    ])

    const rows = computeStandings({
      students: [alice, bob],
      slotsByStudent: slots,
      config: { dropLowestN: 0, audience: 'staff' },
    })

    // cum_correct is the primary key: the metric is "how many questions you got
    // right this semester", and points only break ties within it.
    expect(rows.map((r) => r.studentId)).toEqual(['a', 'b'])
  })

  it('shares a standing between genuinely tied students', () => {
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 7, 5000, 2)]],
      ['b', [slot('q1', 7, 5000, 2)]],
    ])

    const rows = computeStandings({
      students: [alice, bob],
      slotsByStudent: slots,
      config: { dropLowestN: 0, audience: 'staff' },
    })

    expect(rows.map((r) => r.standing)).toEqual([1, 1])
  })

  it('produces an accuracy-only shadow rank that ignores speed (§6.5)', () => {
    // Bob has more points but fewer correct answers. The shadow rank must
    // disagree with the primary standing, which is the whole point of showing
    // both at a contested cutoff.
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 9, 4000, 6)]],
      ['b', [slot('q1', 9, 9000, 1)]],
    ])

    const rows = computeStandings({
      students: [alice, bob],
      slotsByStudent: slots,
      config: { dropLowestN: 0, audience: 'staff' },
    })

    // Primary: Bob first on the points tiebreak. Shadow: tied on accuracy.
    expect(rows.find((r) => r.studentId === 'b')!.standing).toBe(1)
    expect(rows.find((r) => r.studentId === 'a')!.accuracyOnlyRank).toBe(1)
    expect(rows.find((r) => r.studentId === 'b')!.accuracyOnlyRank).toBe(1)
  })

  it('sorts a student with no retained slots last rather than first', () => {
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 3, 2000, 9)]],
      ['b', []],
    ])

    const rows = computeStandings({
      students: [alice, bob],
      slotsByStudent: slots,
      config: { dropLowestN: 0, audience: 'staff' },
    })

    expect(rows.map((r) => r.studentId)).toEqual(['a', 'b'])
    expect(rows[1]!.meanRank).toBeNull()
  })

  it('reports attendance and eligibility per student (§9.6 course CSV)', () => {
    const slots = new Map<string, QuizSlot[]>([
      ['a', [slot('q1', 5, 4000, 2), slot('q2', 0, 0, 30), slot('q3', 6, 5000, 1)]],
    ])

    const rows = computeStandings({
      students: [alice],
      slotsByStudent: slots,
      config: { dropLowestN: 1, audience: 'staff' },
    })

    expect(rows[0]).toMatchObject({
      quizzesEligible: 3,
      quizzesAttended: 2,
      quizzesDropped: 1,
    })
  })
})

describe('flagNearCutoff (§6.5)', () => {
  it('flags rows just above and just below the line', () => {
    const rows = [
      { studentId: 'r1', standing: 1 },
      { studentId: 'r9', standing: 9 },
      { studentId: 'r10', standing: 10 },
      { studentId: 'r11', standing: 11 },
      { studentId: 'r20', standing: 20 },
    ].map((r) => ({
      ...r,
      displayName: r.studentId,
      quizzesEligible: 0,
      quizzesAttended: 0,
      quizzesDropped: 0,
      droppedQuizIds: [],
      cumCorrect: 0,
      cumPoints: 0,
      meanRank: null,
      accuracyOnlyRank: r.standing,
    }))

    const flags = flagNearCutoff(rows, 10, 2)
    expect(flags.get('r1')).toBe('above')
    expect(flags.get('r9')).toBe('near_above')
    expect(flags.get('r10')).toBe('near_above')
    expect(flags.get('r11')).toBe('near_below')
    expect(flags.get('r20')).toBeUndefined()
  })
})
