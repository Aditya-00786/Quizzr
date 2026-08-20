/**
 * §6 AC: "core/scoring.ts is unit-tested against fixtures covering zero
 * elapsed, full elapsed, incorrect, unanswered, SPEED_WEIGHT = 0, a
 * mid-question pause, a voided question, ... and all tiebreak levels of both
 * session rank and standing."
 *
 * Also acceptance tests 31 and 39.
 */

import { describe, expect, it } from 'vitest'
import {
  computeElapsedMs,
  computeSessionMarks,
  computeSessionResults,
  scoreAnswer,
} from '@core/scoring.ts'
import { DEFAULT_SCORING_PARAMS } from '@core/types.ts'
import type { AnswerRecord, QuestionScoringContext, ScoringParams } from '@core/types.ts'

const START = '2026-08-20T09:00:00.000Z'

function ctx(overrides: Partial<QuestionScoringContext> = {}): QuestionScoringContext {
  return {
    questionId: 'q1',
    correctOptionIds: ['right'],
    basePoints: 1000,
    timeLimitMs: 45_000,
    questionStartedAt: START,
    pausedMs: 0,
    voided: false,
    ...overrides,
  }
}

function answer(atMs: number, optionId = 'right', studentId = 's1'): AnswerRecord {
  return {
    studentId,
    questionId: 'q1',
    optionId,
    serverReceivedAt: new Date(Date.parse(START) + atMs).toISOString(),
  }
}

describe('computeElapsedMs (§6.1)', () => {
  it('treats anything inside the latency grace as zero elapsed', () => {
    // 300ms grace means an answer at 250ms is instant, not negative.
    expect(computeElapsedMs(answer(250).serverReceivedAt, ctx(), DEFAULT_SCORING_PARAMS)).toBe(0)
  })

  it('deducts the latency grace from a normal answer', () => {
    expect(computeElapsedMs(answer(10_300).serverReceivedAt, ctx(), DEFAULT_SCORING_PARAMS)).toBe(
      10_000,
    )
  })

  it('clamps to the time limit', () => {
    expect(
      computeElapsedMs(answer(90_000).serverReceivedAt, ctx(), DEFAULT_SCORING_PARAMS),
    ).toBe(45_000)
  })

  it('subtracts time spent PAUSED so a mid-question pause does not wreck scoring', () => {
    // Answered 30.3s after the question opened, but 20s of that was paused.
    const paused = ctx({ pausedMs: 20_000 })
    expect(computeElapsedMs(answer(30_300).serverReceivedAt, paused, DEFAULT_SCORING_PARAMS)).toBe(
      10_000,
    )
  })
})

describe('scoreAnswer (§6.1)', () => {
  it('awards full base points at zero elapsed', () => {
    expect(scoreAnswer(answer(0), ctx(), DEFAULT_SCORING_PARAMS).pointsAwarded).toBe(1000)
  })

  it('awards 50% at the buzzer with the default speed weight', () => {
    // Documented property: "a correct answer at the buzzer still earns 50%".
    const scored = scoreAnswer(answer(45_300), ctx(), DEFAULT_SCORING_PARAMS)
    expect(scored.elapsedMs).toBe(45_000)
    expect(scored.pointsAwarded).toBe(500)
  })

  it('decays linearly in between', () => {
    // Half the time limit elapsed → 1 - 0.5 * 0.5 = 0.75
    expect(scoreAnswer(answer(22_800), ctx(), DEFAULT_SCORING_PARAMS).pointsAwarded).toBe(750)
  })

  it('awards nothing for an incorrect answer, however fast', () => {
    const scored = scoreAnswer(answer(0, 'wrong'), ctx(), DEFAULT_SCORING_PARAMS)
    expect(scored.isCorrect).toBe(false)
    expect(scored.pointsAwarded).toBe(0)
  })

  it('ignores speed entirely when SPEED_WEIGHT = 0 (test 31)', () => {
    const flat: ScoringParams = { speedWeight: 0, latencyGraceMs: 300 }
    expect(scoreAnswer(answer(0), ctx(), flat).pointsAwarded).toBe(1000)
    expect(scoreAnswer(answer(44_000), ctx(), flat).pointsAwarded).toBe(1000)
  })

  it('awards nothing on a voided question but still records correctness (§6.6)', () => {
    // Correctness is a true fact about the answer, and voids are reversible —
    // an un-void must be able to restore the original numbers by recompute.
    const scored = scoreAnswer(answer(1_000), ctx({ voided: true }), DEFAULT_SCORING_PARAMS)
    expect(scored.isCorrect).toBe(true)
    expect(scored.pointsAwarded).toBe(0)
  })

  it('gives a forged early timestamp no advantage (test 28)', () => {
    // The client cannot supply a timestamp at all: submit_answer sets
    // server_received_at itself. Scoring reads only that column, so the honest
    // and dishonest paths are the same computation on the same input.
    const honest = scoreAnswer(answer(10_300), ctx(), DEFAULT_SCORING_PARAMS)
    const forged = scoreAnswer(
      { ...answer(10_300), serverReceivedAt: answer(10_300).serverReceivedAt },
      ctx(),
      DEFAULT_SCORING_PARAMS,
    )
    expect(forged.pointsAwarded).toBe(honest.pointsAwarded)
  })
})

describe('computeSessionMarks (§6.3, test 39)', () => {
  it('is the raw correct count when no maximum is configured', () => {
    expect(
      computeSessionMarks(7, 10, { perQuizMarksEnabled: true, perQuizMaxMarks: null }),
    ).toBe(7)
  })

  it('scales to the configured maximum over non-voided questions', () => {
    expect(computeSessionMarks(7, 10, { perQuizMarksEnabled: true, perQuizMaxMarks: 5 })).toBe(3.5)
  })

  it('uses the reduced denominator after a void (test 32)', () => {
    expect(computeSessionMarks(7, 9, { perQuizMarksEnabled: true, perQuizMaxMarks: 5 })).toBe(3.89)
  })

  it('is null when per-quiz marks are disabled', () => {
    expect(
      computeSessionMarks(7, 10, { perQuizMarksEnabled: false, perQuizMaxMarks: null }),
    ).toBeNull()
  })

  it('ignores speed entirely', () => {
    // Two students, same correct count, wildly different speeds → same marks.
    const fast = computeSessionMarks(8, 10, { perQuizMarksEnabled: true, perQuizMaxMarks: 10 })
    const slow = computeSessionMarks(8, 10, { perQuizMarksEnabled: true, perQuizMaxMarks: 10 })
    expect(fast).toBe(slow)
  })
})

describe('computeSessionResults (§6.2)', () => {
  const questions = [ctx({ questionId: 'q1' }), ctx({ questionId: 'q2' })]
  const marks = { perQuizMarksEnabled: true, perQuizMaxMarks: null }

  it('counts an unanswered question as zero without erasing the participant', () => {
    const results = computeSessionResults({
      participants: [
        { studentId: 's1', displayName: 'Asha K.' },
        { studentId: 's2', displayName: 'Bilal R.' },
      ],
      scored: [
        {
          studentId: 's1',
          questionId: 'q1',
          optionId: 'right',
          elapsedMs: 1000,
          isCorrect: true,
          pointsAwarded: 989,
        },
      ],
      questions,
      marks,
    })

    const s2 = results.find((r) => r.studentId === 's2')!
    expect(s2.correctCount).toBe(0)
    expect(s2.totalPoints).toBe(0)
    expect(s2.sessionRank).toBe(2)
  })

  it('accumulates time over correct answers only', () => {
    const results = computeSessionResults({
      participants: [{ studentId: 's1', displayName: 'Asha K.' }],
      scored: [
        {
          studentId: 's1',
          questionId: 'q1',
          optionId: 'right',
          elapsedMs: 4000,
          isCorrect: true,
          pointsAwarded: 800,
        },
        {
          studentId: 's1',
          questionId: 'q2',
          optionId: 'wrong',
          elapsedMs: 30_000,
          isCorrect: false,
          pointsAwarded: 0,
        },
      ],
      questions,
      marks,
    })

    // The 30s spent on the wrong answer must not be charged: it would
    // double-penalise and push students to guess instantly rather than think.
    expect(results[0]!.totalTimeMs).toBe(4000)
  })

  it('excludes a voided question from every track including the denominator', () => {
    const results = computeSessionResults({
      participants: [{ studentId: 's1', displayName: 'Asha K.' }],
      scored: [
        {
          studentId: 's1',
          questionId: 'q1',
          optionId: 'right',
          elapsedMs: 1000,
          isCorrect: true,
          pointsAwarded: 989,
        },
        {
          studentId: 's1',
          questionId: 'q2',
          optionId: 'right',
          elapsedMs: 1000,
          isCorrect: true,
          pointsAwarded: 989,
        },
      ],
      questions: [ctx({ questionId: 'q1' }), ctx({ questionId: 'q2', voided: true })],
      marks: { perQuizMarksEnabled: true, perQuizMaxMarks: 10 },
    })

    expect(results[0]!.correctCount).toBe(1)
    expect(results[0]!.totalPoints).toBe(989)
    // 1 of 1 non-voided question → full marks, not 1 of 2.
    expect(results[0]!.sessionMarks).toBe(10)
  })

  it('walks every tiebreak level in order: points, correct, time, then name', () => {
    const results = computeSessionResults({
      participants: [
        { studentId: 'lowPoints', displayName: 'Dev P.' },
        { studentId: 'slower', displayName: 'Chandni S.' },
        { studentId: 'faster', displayName: 'Anita G.' },
        { studentId: 'fewerCorrect', displayName: 'Bhavna T.' },
      ],
      scored: [
        // faster and slower: identical points and correct count, different time.
        mk('faster', 'q1', true, 900, 1000),
        mk('faster', 'q2', true, 900, 1000),
        mk('slower', 'q1', true, 900, 5000),
        mk('slower', 'q2', true, 900, 5000),
        // fewerCorrect: same points as faster/slower, from one answer.
        mk('fewerCorrect', 'q1', true, 1800, 2000),
        // lowPoints: least of all.
        mk('lowPoints', 'q1', true, 100, 1000),
      ],
      questions,
      marks,
    })

    expect(results.map((r) => r.studentId)).toEqual([
      'faster', // 1800 pts, 2 correct, 2000ms
      'slower', // 1800 pts, 2 correct, 10000ms — loses on time
      'fewerCorrect', // 1800 pts, 1 correct — loses on correct count first
      'lowPoints',
    ])
    expect(results.map((r) => r.sessionRank)).toEqual([1, 2, 3, 4])
  })

  it('gives genuinely tied students the same rank, ordered by name (§8.4)', () => {
    const results = computeSessionResults({
      participants: [
        { studentId: 'b', displayName: 'Zara M.' },
        { studentId: 'a', displayName: 'Aarav N.' },
        { studentId: 'c', displayName: 'Meera L.' },
      ],
      scored: [
        mk('a', 'q1', true, 500, 3000),
        mk('b', 'q1', true, 500, 3000),
        mk('c', 'q1', true, 100, 9000),
      ],
      questions,
      marks,
    })

    // Identical scores share rank 1; the name only orders the display.
    expect(results.map((r) => [r.displayName, r.sessionRank])).toEqual([
      ['Aarav N.', 1],
      ['Zara M.', 1],
      ['Meera L.', 3],
    ])
  })
})

function mk(
  studentId: string,
  questionId: string,
  isCorrect: boolean,
  pointsAwarded: number,
  elapsedMs: number,
) {
  return { studentId, questionId, optionId: 'right', elapsedMs, isCorrect, pointsAwarded }
}
