/**
 * Acceptance tests 34, 36 and 42, plus the §7.4 incomplete-quiz rule (test 40).
 *
 * The risk register rates a wrong slot set as "High — silently wrong marks" and
 * calls tests 34–36 the most important in the suite.
 */

import { describe, expect, it } from 'vitest'
import { buildQuizSlots, classifyQuiz, sectionAt } from '@core/quizSlots.ts'
import type { DeliveryResult, QuizInput, StudentInput } from '@core/types.ts'

const SECTIONS = ['secA', 'secB']

function quiz(overrides: Partial<QuizInput> = {}): QuizInput {
  return {
    quizId: 'quiz1',
    quizDate: '2026-08-10T09:00:00.000Z',
    countsTowardStandings: true,
    deleted: false,
    deliveries: [
      { sessionId: 'sesA', sectionId: 'secA', state: 'ENDED', fullyVoided: false },
      { sessionId: 'sesB', sectionId: 'secB', state: 'ENDED', fullyVoided: false },
    ],
    ...overrides,
  }
}

function student(id: string, sectionId: string): StudentInput {
  return {
    studentId: id,
    displayName: id,
    sectionHistory: [{ sectionId, fromAt: '2026-01-01T00:00:00.000Z', toAt: null }],
  }
}

function result(
  sessionId: string,
  studentId: string,
  correctCount: number,
  totalPoints: number,
  sessionRank: number,
): DeliveryResult {
  return { sessionId, studentId, correctCount, totalPoints, totalTimeMs: 1000, sessionRank }
}

describe('classifyQuiz (§6.4)', () => {
  it('excludes a quiz the instructor marked as not counting', () => {
    expect(classifyQuiz(quiz({ countsTowardStandings: false }), SECTIONS, 'staff')).toMatchObject({
      eligible: false,
      reason: 'excluded_by_instructor',
    })
  })

  it('excludes a quiz where any section abandoned its delivery', () => {
    const abandoned = quiz({
      deliveries: [
        { sessionId: 'sesA', sectionId: 'secA', state: 'ENDED', fullyVoided: false },
        { sessionId: 'sesB', sectionId: 'secB', state: 'ABANDONED', fullyVoided: false },
      ],
    })
    // An abandoned session is not an absence: it removes the quiz for everyone
    // and consumes nobody's drop allowance.
    expect(classifyQuiz(abandoned, SECTIONS, 'staff')).toMatchObject({
      eligible: false,
      reason: 'abandoned',
    })
  })

  it('excludes a fully voided quiz', () => {
    const voided = quiz({
      deliveries: [
        { sessionId: 'sesA', sectionId: 'secA', state: 'ENDED', fullyVoided: true },
        { sessionId: 'sesB', sectionId: 'secB', state: 'ENDED', fullyVoided: true },
      ],
    })
    expect(classifyQuiz(voided, SECTIONS, 'staff')).toMatchObject({
      eligible: false,
      reason: 'fully_voided',
    })
  })

  it('holds an incomplete quiz out of the student view but keeps it for staff (test 40)', () => {
    const incomplete = quiz({
      deliveries: [
        { sessionId: 'sesA', sectionId: 'secA', state: 'ENDED', fullyVoided: false },
        { sessionId: 'sesB', sectionId: 'secB', state: 'LOBBY', fullyVoided: false },
      ],
    })
    expect(classifyQuiz(incomplete, SECTIONS, 'staff').eligible).toBe(true)
    expect(classifyQuiz(incomplete, SECTIONS, 'student')).toMatchObject({
      eligible: false,
      reason: 'incomplete',
    })
  })
})

describe('buildQuizSlots (test 34)', () => {
  it('fills each slot from the student’s OWN section delivery', () => {
    const { slotsByStudent } = buildQuizSlots({
      students: [student('a1', 'secA'), student('b1', 'secB')],
      quizzes: [quiz()],
      sectionIds: SECTIONS,
      results: [result('sesA', 'a1', 8, 7000, 1), result('sesB', 'b1', 5, 4000, 3)],
      audience: 'staff',
    })

    expect(slotsByStudent.get('a1')![0]).toMatchObject({ sessionId: 'sesA', correctCount: 8 })
    expect(slotsByStudent.get('b1')![0]).toMatchObject({ sessionId: 'sesB', correctCount: 5 })
  })

  it('never marks a Section A student absent for Section B’s delivery', () => {
    // a1 attended their own session. If slots were assembled per session rather
    // than per quiz, a1 would also hold a zero for sesB.
    const { slotsByStudent } = buildQuizSlots({
      students: [student('a1', 'secA')],
      quizzes: [quiz()],
      sectionIds: SECTIONS,
      results: [result('sesA', 'a1', 8, 7000, 1)],
      audience: 'staff',
    })

    expect(slotsByStudent.get('a1')).toHaveLength(1)
    expect(slotsByStudent.get('a1')![0]!.absent).toBe(false)
  })

  it('enters a missed quiz as a zero ranked last (test 36)', () => {
    const { slotsByStudent } = buildQuizSlots({
      students: [student('a1', 'secA'), student('a2', 'secA')],
      quizzes: [quiz()],
      sectionIds: SECTIONS,
      results: [result('sesA', 'a2', 6, 5000, 1)],
      audience: 'staff',
    })

    expect(slotsByStudent.get('a1')![0]).toMatchObject({
      correctCount: 0,
      totalPoints: 0,
      absent: true,
      sessionRank: 2, // last, behind the one student who did attend
    })
  })

  it('gives no slot at all when the student’s own section has not delivered yet', () => {
    const incomplete = quiz({
      deliveries: [
        { sessionId: 'sesA', sectionId: 'secA', state: 'ENDED', fullyVoided: false },
        { sessionId: 'sesB', sectionId: 'secB', state: 'LOBBY', fullyVoided: false },
      ],
    })

    const { slotsByStudent } = buildQuizSlots({
      students: [student('b1', 'secB')],
      quizzes: [incomplete],
      sectionIds: SECTIONS,
      results: [],
      audience: 'staff',
    })

    // Not an absence — there is nothing b1 could have attended.
    expect(slotsByStudent.get('b1')).toHaveLength(0)
  })
})

describe('section moves (test 42)', () => {
  const mover: StudentInput = {
    studentId: 'm1',
    displayName: 'Mover',
    sectionHistory: [
      { sectionId: 'secA', fromAt: '2026-01-01T00:00:00.000Z', toAt: '2026-08-15T00:00:00.000Z' },
      { sectionId: 'secB', fromAt: '2026-08-15T00:00:00.000Z', toAt: null },
    ],
  }

  it('resolves the section a student belonged to at a given date', () => {
    expect(sectionAt(mover, '2026-08-10T09:00:00.000Z')).toBe('secA')
    expect(sectionAt(mover, '2026-08-20T09:00:00.000Z')).toBe('secB')
  })

  it('evaluates each quiz against the section held on that quiz’s date', () => {
    const before = quiz({ quizId: 'before', quizDate: '2026-08-10T09:00:00.000Z' })
    const after = quiz({
      quizId: 'after',
      quizDate: '2026-08-20T09:00:00.000Z',
      deliveries: [
        { sessionId: 'sesA2', sectionId: 'secA', state: 'ENDED', fullyVoided: false },
        { sessionId: 'sesB2', sectionId: 'secB', state: 'ENDED', fullyVoided: false },
      ],
    })

    const { slotsByStudent } = buildQuizSlots({
      students: [mover],
      quizzes: [before, after],
      sectionIds: SECTIONS,
      results: [result('sesA', 'm1', 7, 6000, 1), result('sesB2', 'm1', 9, 8000, 1)],
      audience: 'staff',
    })

    const slots = slotsByStudent.get('m1')!
    expect(slots.find((s) => s.quizId === 'before')!.sessionId).toBe('sesA')
    expect(slots.find((s) => s.quizId === 'after')!.sessionId).toBe('sesB2')
    // History preserved: both slots are filled, neither is a zero.
    expect(slots.every((s) => !s.absent)).toBe(true)
  })

  it('gives a mid-semester admit zeros for quizzes that ran before admission', () => {
    const admitted: StudentInput = {
      studentId: 'late1',
      displayName: 'Late Admit',
      sectionHistory: [{ sectionId: 'secA', fromAt: '2026-08-18T00:00:00.000Z', toAt: null }],
    }

    const { slotsByStudent } = buildQuizSlots({
      students: [admitted],
      quizzes: [quiz({ quizDate: '2026-08-10T09:00:00.000Z' })],
      sectionIds: SECTIONS,
      results: [],
      audience: 'staff',
    })

    // §6.4: "holds zeros for quizzes that ran before their admission, same as
    // any absence" — and drop-lowest is what absorbs them.
    expect(slotsByStudent.get('late1')![0]).toMatchObject({ correctCount: 0, absent: true })
  })
})
