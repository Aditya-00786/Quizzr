/**
 * Quiz-slot assembly (PRD §6.4 step 1) — the load-bearing idea of the whole
 * standings model, and the one the risk register calls "silently wrong marks"
 * if it goes wrong.
 *
 * Every student has exactly one slot per quiz, filled by THEIR OWN SECTION's
 * delivery, or empty if they missed it. That is what makes combined standings
 * across sections coherent: denominators match automatically, and a Section A
 * student is never marked absent for a Section B session they were never
 * eligible to attend.
 *
 * Tests 34 and 36 live here.
 */

import type { DeliveryResult, QuizInput, QuizSlot, StudentInput } from './types.ts'

export interface QuizSlotInput {
  students: readonly StudentInput[]
  quizzes: readonly QuizInput[]
  /** Every section currently in the course, used to detect incompleteness. */
  sectionIds: readonly string[]
  results: readonly DeliveryResult[]
  /** 'student' holds out quizzes not yet delivered by every section (§7.4). */
  audience: 'staff' | 'student'
}

export interface QuizEligibility {
  quizId: string
  eligible: boolean
  /** Why it was excluded — surfaced in the UI so numbers are explainable. */
  reason?: 'excluded_by_instructor' | 'deleted' | 'abandoned' | 'fully_voided' | 'incomplete'
}

export interface QuizSlotOutput {
  eligibility: QuizEligibility[]
  slotsByStudent: Map<string, QuizSlot[]>
}

/**
 * §6.4: excluded from every student's slot set are quizzes with
 * counts_toward_standings = false, deleted quizzes, and quizzes where any
 * section's delivery was ABANDONED or fully voided.
 *
 * An abandoned session is NOT an absence and consumes nobody's drop allowance —
 * so it removes the quiz for everyone rather than scoring a zero.
 */
export function classifyQuiz(
  quiz: QuizInput,
  sectionIds: readonly string[],
  audience: 'staff' | 'student',
): QuizEligibility {
  if (quiz.deleted) return { quizId: quiz.quizId, eligible: false, reason: 'deleted' }
  if (!quiz.countsTowardStandings) {
    return { quizId: quiz.quizId, eligible: false, reason: 'excluded_by_instructor' }
  }
  if (quiz.deliveries.some((d) => d.state === 'ABANDONED')) {
    return { quizId: quiz.quizId, eligible: false, reason: 'abandoned' }
  }
  if (quiz.deliveries.length > 0 && quiz.deliveries.every((d) => d.fullyVoided)) {
    return { quizId: quiz.quizId, eligible: false, reason: 'fully_voided' }
  }

  // Incomplete = at least one section has not delivered. Included in the
  // instructor's live view, excluded from anything shown to students, so
  // Section A never appears to have banked points for a quiz Section B has not
  // sat — and so the board does not leak which quizzes have already run (§7.4).
  const delivered = new Set(
    quiz.deliveries.filter((d) => d.state === 'ENDED').map((d) => d.sectionId),
  )
  const complete = sectionIds.every((id) => delivered.has(id))
  if (!complete && audience === 'student') {
    return { quizId: quiz.quizId, eligible: false, reason: 'incomplete' }
  }

  return { quizId: quiz.quizId, eligible: true }
}

/**
 * The section a student belonged to at a given moment (§3.4.3, test 42).
 *
 * A student admitted mid-semester has no membership covering earlier quizzes.
 * §6.4 says they "hold zeros for quizzes that ran before their admission, same
 * as any absence", so we fall back to their earliest section, which produces a
 * synthetic zero rather than no slot at all.
 */
export function sectionAt(student: StudentInput, at: string): string | null {
  const t = Date.parse(at)
  for (const m of student.sectionHistory) {
    const from = Date.parse(m.fromAt)
    const to = m.toAt === null ? Number.POSITIVE_INFINITY : Date.parse(m.toAt)
    if (t >= from && t < to) return m.sectionId
  }
  return student.sectionHistory[0]?.sectionId ?? null
}

export function buildQuizSlots(input: QuizSlotInput): QuizSlotOutput {
  const eligibility = input.quizzes.map((q) =>
    classifyQuiz(q, input.sectionIds, input.audience),
  )
  const eligibleQuizzes = input.quizzes.filter(
    (q) => eligibility.find((e) => e.quizId === q.quizId)?.eligible,
  )

  // Index results by (session, student) and precompute each delivery's last
  // rank, which is what an absence is scored as (§6.4).
  const resultsBySession = new Map<string, Map<string, DeliveryResult>>()
  const lastRankBySession = new Map<string, number>()
  for (const r of input.results) {
    let bySession = resultsBySession.get(r.sessionId)
    if (!bySession) {
      bySession = new Map()
      resultsBySession.set(r.sessionId, bySession)
    }
    bySession.set(r.studentId, r)
    lastRankBySession.set(
      r.sessionId,
      Math.max(lastRankBySession.get(r.sessionId) ?? 0, r.sessionRank),
    )
  }

  const slotsByStudent = new Map<string, QuizSlot[]>()

  for (const student of input.students) {
    const slots: QuizSlot[] = []

    for (const quiz of eligibleQuizzes) {
      const sectionId = sectionAt(student, quiz.quizDate)
      if (sectionId === null) continue

      const delivery = quiz.deliveries.find(
        (d) => d.sectionId === sectionId && d.state === 'ENDED',
      )
      // Their own section has not delivered this quiz yet. Not an absence —
      // there is nothing they could have attended.
      if (!delivery) continue

      const result = resultsBySession.get(delivery.sessionId)?.get(student.studentId)

      if (result) {
        slots.push({
          quizId: quiz.quizId,
          quizDate: quiz.quizDate,
          sessionId: delivery.sessionId,
          correctCount: result.correctCount,
          totalPoints: result.totalPoints,
          totalTimeMs: result.totalTimeMs,
          sessionRank: result.sessionRank,
          absent: false,
        })
      } else {
        slots.push({
          quizId: quiz.quizId,
          quizDate: quiz.quizDate,
          sessionId: delivery.sessionId,
          correctCount: 0,
          totalPoints: 0,
          totalTimeMs: 0,
          sessionRank: (lastRankBySession.get(delivery.sessionId) ?? 0) + 1,
          absent: true,
        })
      }
    }

    slotsByStudent.set(student.studentId, slots)
  }

  return { eligibility, slotsByStudent }
}
