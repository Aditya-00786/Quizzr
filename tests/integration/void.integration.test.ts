/**
 * Void, propagation, late admission, reconnect and the watchdog.
 *
 * Acceptance tests 19, 25, 32, 33, 43 and 45 against the live stack.
 *
 * Test 32 is the important one: "voiding removes the question from correct
 * counts, points, time AND THE DENOMINATOR". The denominator is the part that
 * changes every student's mark and the part easiest to leave out.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import {
  adminClient,
  deadlineLateBy,
  measureServerClock,
  seed,
  teardown,
  ANON_KEY,
  PASSWORD,
  SUPABASE_URL,
} from './harness.ts'
import type { Fixture } from './harness.ts'
import type { SessionState, TransitionAction } from '../../src/core/types.ts'

let fx: Fixture
const admin = adminClient()

beforeAll(async () => {
  fx = await seed()
}, 60_000)

afterAll(async () => {
  if (fx) await teardown(fx)
}, 60_000)

async function advance(
  sessionId: string,
  action: TransitionAction,
  from: SessionState,
  persona: 'owner' | 'ta' = 'owner',
): Promise<Record<string, unknown>> {
  const { data, error } = await fx.personas[persona].client.functions.invoke('advance_session', {
    body: { sessionId, expectedFromState: from, action },
  })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        return (await context.json()) as Record<string, unknown>
      } catch {
        return { ok: false, error: error.message }
      }
    }
    return { ok: false, error: error.message }
  }
  return data as Record<string, unknown>
}

async function doVoid(
  body: Record<string, unknown>,
  persona: 'owner' | 'ta' | 'coInstructor' | 'studentA' = 'owner',
): Promise<Record<string, unknown>> {
  const { data, error } = await fx.personas[persona].client.functions.invoke('void_question', {
    body,
  })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        return (await context.json()) as Record<string, unknown>
      } catch {
        return { ok: false, error: error.message }
      }
    }
    return { ok: false, error: error.message }
  }
  return data as Record<string, unknown>
}

async function participant(sessionId: string, studentId: string) {
  const { data } = await admin
    .from('session_participants')
    .select('correct_count, total_points, total_time_ms, session_marks')
    .eq('session_id', sessionId)
    .eq('student_id', studentId)
    .single()
  return data as {
    correct_count: number
    total_points: number
    total_time_ms: number
    session_marks: number | null
  }
}

/**
 * Delivers two questions to section A's session, both answered correctly, so a
 * void has something to remove. Marks are scaled to 10 so the denominator is
 * visible in the number.
 */
async function deliverTwoQuestions(): Promise<void> {
  await admin
    .from('course_settings')
    .update({ per_quiz_marks_enabled: true, per_quiz_max_marks: 10 })
    .eq('course_id', fx.courseId)

  // The harness leaves session A in QUESTION_ACTIVE on question 1.
  await fx.personas.studentA.client.rpc('submit_answer', {
    p_session_id: fx.sessionAId,
    p_question_id: fx.questionIds[0],
    p_option_id: fx.correctOptionIds[0],
  })
  const closed = await advance(fx.sessionAId, 'FORCE_CLOSE', 'QUESTION_ACTIVE')
  expect(closed.ok, JSON.stringify(closed)).toBe(true)

  await advance(fx.sessionAId, 'NEXT', 'SHOWING_STATS')
  const opened = await advance(fx.sessionAId, 'COUNTDOWN_ELAPSED', 'TRANSITION_COUNTDOWN')
  expect(opened.ok, JSON.stringify(opened)).toBe(true)

  await fx.personas.studentA.client.rpc('submit_answer', {
    p_session_id: fx.sessionAId,
    p_question_id: fx.questionIds[1],
    p_option_id: fx.correctOptionIds[1],
  })
  await advance(fx.sessionAId, 'FORCE_CLOSE', 'QUESTION_ACTIVE')
}

describe('32. voiding removes the question from every track and the denominator', () => {
  it('recomputes correct count, points, time and marks', async () => {
    await deliverTwoQuestions()

    const before = await participant(fx.sessionAId, fx.studentARosterId)
    expect(before.correct_count).toBe(2)
    expect(before.total_points).toBeGreaterThan(0)
    // 2 of 2 delivered × 10.
    expect(Number(before.session_marks)).toBe(10)

    const pointsOfQ1 = await admin
      .from('answers')
      .select('points_awarded, elapsed_ms')
      .eq('session_id', fx.sessionAId)
      .eq('question_id', fx.questionIds[0])
      .eq('student_id', fx.studentARosterId)
      .single()

    const result = await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[0],
      reason: 'Option B was also correct',
      propagate: false,
    })
    expect(result.ok, JSON.stringify(result)).toBe(true)

    const after = await participant(fx.sessionAId, fx.studentARosterId)
    expect(after.correct_count).toBe(1)
    expect(after.total_points).toBe(before.total_points - pointsOfQ1.data!.points_awarded!)
    expect(after.total_time_ms).toBe(before.total_time_ms - pointsOfQ1.data!.elapsed_ms!)
    // THE DENOMINATOR: 1 of 1 remaining delivered question × 10 = 10, not 1 of
    // 2 = 5. If the void left the denominator at 2, this would read 5.
    expect(Number(after.session_marks)).toBe(10)
  })

  it('requires a reason', async () => {
    const result = await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[1],
      reason: '   ',
    })
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ERR_REASON_REQUIRED')
  })

  it('is reversible, restoring the original numbers exactly', async () => {
    const voided = await participant(fx.sessionAId, fx.studentARosterId)
    expect(voided.correct_count).toBe(1)

    const result = await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[0],
      unvoid: true,
      propagate: false,
    })
    expect(result.ok, JSON.stringify(result)).toBe(true)

    const restored = await participant(fx.sessionAId, fx.studentARosterId)
    expect(restored.correct_count).toBe(2)
    expect(Number(restored.session_marks)).toBe(10)
  })

  it('a student cannot void anything', async () => {
    const result = await doVoid(
      { sessionId: fx.sessionAId, questionId: fx.questionIds[0], reason: 'let me out' },
      'studentA',
    )
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ERR_FORBIDDEN')
  })
})

describe('25. a TA void is immediate, notifies, and is reversible by others', () => {
  it('applies immediately when a TA does it', async () => {
    const result = await doVoid(
      {
        sessionId: fx.sessionAId,
        questionId: fx.questionIds[1],
        reason: 'Ambiguous wording',
        propagate: false,
      },
      'ta',
    )
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.notifiedStaff).toBe(true)

    const { data } = await admin
      .from('session_questions')
      .select('voided_at, void_reason')
      .eq('session_id', fx.sessionAId)
      .eq('question_id', fx.questionIds[1])
      .single()
    expect(data!.voided_at).not.toBeNull()
    expect(data!.void_reason).toBe('Ambiguous wording')
  })

  it('notifies owners and co-instructors, and not the TA', async () => {
    const owner = await fx.personas.owner.client
      .from('staff_notifications')
      .select('kind, payload')
      .eq('course_id', fx.courseId)
      .is('acknowledged_at', null)
    expect(owner.error).toBeNull()
    expect(owner.data!.length).toBeGreaterThan(0)
    expect(owner.data![0]!.kind).toBe('ta_void')

    const co = await fx.personas.coInstructor.client
      .from('staff_notifications')
      .select('id')
      .eq('course_id', fx.courseId)
    expect(co.data!.length).toBeGreaterThan(0)

    // A TA holds void_questions but not manage_course, so the notice about
    // their own action is not theirs to clear.
    const ta = await fx.personas.ta.client
      .from('staff_notifications')
      .select('id')
      .eq('course_id', fx.courseId)
    expect(ta.data ?? []).toEqual([])
  })

  it('a TA cannot reverse a void; an owner can', async () => {
    const byTa = await doVoid(
      { sessionId: fx.sessionAId, questionId: fx.questionIds[1], unvoid: true, propagate: false },
      'ta',
    )
    expect(byTa.ok).toBe(false)
    expect(byTa.error).toBe('ERR_REVERSE_FORBIDDEN')

    const byOwner = await doVoid(
      { sessionId: fx.sessionAId, questionId: fx.questionIds[1], unvoid: true, propagate: false },
      'owner',
    )
    expect(byOwner.ok, JSON.stringify(byOwner)).toBe(true)
  })
})

describe('33. cross-section propagation', () => {
  it('applies the void to every delivery of the quiz when accepted', async () => {
    const result = await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[0],
      reason: 'Bad in every room',
      propagate: true,
    })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    // Both section A's and section B's deliveries.
    expect((result.appliedTo as unknown[]).length).toBe(2)

    for (const sessionId of [fx.sessionAId, fx.sessionBId]) {
      const { data } = await admin
        .from('session_questions')
        .select('voided_at')
        .eq('session_id', sessionId)
        .eq('question_id', fx.questionIds[0])
        .single()
      expect(data!.voided_at, `session ${sessionId} was not voided`).not.toBeNull()
    }
  })

  it('records the decision when propagation is declined', async () => {
    await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[0],
      unvoid: true,
      propagate: true,
    })

    const result = await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[0],
      reason: 'Only this room was affected',
      propagate: false,
    })
    expect(result.ok).toBe(true)
    expect((result.appliedTo as unknown[]).length).toBe(1)

    // Section B must be untouched...
    const other = await admin
      .from('session_questions')
      .select('voided_at')
      .eq('session_id', fx.sessionBId)
      .eq('question_id', fx.questionIds[0])
      .single()
    expect(other.data!.voided_at).toBeNull()

    // ...and the decision recorded, because §6.6 says declining is allowed but
    // must not be silent: it breaks cross-section comparability.
    const audit = await admin
      .from('audit_log')
      .select('payload')
      .eq('action', 'question.void')
      .order('at', { ascending: false })
      .limit(1)
      .single()
    expect(audit.data!.payload.propagationDeclined).toBe(true)
  })
})

describe('19. approval mid-session admits the student', () => {
  it('admits them and scores already-closed questions as unanswered', async () => {
    // Clean slate for the numbers below.
    await doVoid({
      sessionId: fx.sessionAId,
      questionId: fx.questionIds[0],
      unvoid: true,
      propagate: true,
    })

    const request = await fx.personas.unrostered.client.rpc('request_access', {
      p_join_code: fx.joinCodeA,
      p_bits_id: '2023H1234321G',
    })
    expect(request.data.ok).toBe(true)

    const approved = await fx.personas.owner.client.functions.invoke('access_requests', {
      body: {
        action: 'approve_new',
        courseId: fx.courseId,
        requestId: request.data.requestId,
        sectionId: fx.sectionAId,
        studentName: 'Late Arrival',
      },
    })
    expect(approved.error).toBeNull()

    // They join the session already in progress.
    const join = await fx.personas.unrostered.client.rpc('join_session', {
      p_join_code: fx.joinCodeA,
    })
    expect(join.data.ok, JSON.stringify(join.data)).toBe(true)

    const { data } = await admin
      .from('session_participants')
      .select('late_join, correct_count')
      .eq('session_id', fx.sessionAId)
      .eq('student_id', join.data.studentId)
      .single()
    expect(data!.late_join).toBe(true)

    // Re-rank with them in the room: the two closed questions score as
    // unanswered for them, exactly like any other absence.
    await advance(fx.sessionAId, 'END', 'SHOWING_STATS')
    const after = await participant(fx.sessionAId, join.data.studentId as string)
    expect(after.correct_count).toBe(0)
    expect(after.total_points).toBe(0)
    expect(Number(after.session_marks)).toBe(0)
  })
})

describe('43. reconnect', () => {
  it('a fresh client recovers the correct state and cumulative points', async () => {
    // A reconnect is indistinguishable from a new client with the same
    // credentials: no state lives on the phone that the server does not hold.
    const reconnected = createClient(SUPABASE_URL(), ANON_KEY(), {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const signedIn = await reconnected.auth.signInWithPassword({
      email: fx.personas.studentA.email,
      password: PASSWORD,
    })
    expect(signedIn.error).toBeNull()

    const state = await reconnected
      .from('v_session_public')
      .select('state, current_index, reveal_payload')
      .eq('id', fx.sessionAId)
      .single()
    expect(state.error).toBeNull()
    expect(state.data!.state).toBe('ENDED')

    const standing = await reconnected.rpc('get_own_session_standing', {
      p_session_id: fx.sessionAId,
    })
    expect(standing.data.ok).toBe(true)
    // The cumulative figure survives the reconnect because it never lived on
    // the client.
    expect(standing.data.correctCount).toBe(2)
    expect(standing.data.totalPoints).toBeGreaterThan(0)
  })
})

describe('45. the watchdog closes a question with no client running', () => {
  it('closes a question left past its deadline', async () => {
    // Section B's session is in LOBBY; start it, then push its deadline into the
    // past and touch nothing. Only pg_cron can move it from here.
    const started = await advance(fx.sessionBId, 'START', 'LOBBY')
    expect(started.ok, JSON.stringify(started)).toBe(true)

    const clock = await measureServerClock(fx.personas.owner.client)
    await admin
      .from('sessions')
      .update({ deadline_at: deadlineLateBy(6_000, clock) })
      .eq('id', fx.sessionBId)

    // The watchdog runs every 2s and closes anything past deadline + 3s.
    let state = 'QUESTION_ACTIVE'
    for (let i = 0; i < 12 && state === 'QUESTION_ACTIVE'; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      const { data } = await admin
        .from('sessions')
        .select('state')
        .eq('id', fx.sessionBId)
        .single()
      state = data!.state as string
    }

    expect(state, 'the watchdog did not close the question — check configure_watchdog()').toBe(
      'SHOWING_STATS',
    )

    // And it did the full job, not just the state flip.
    const { data } = await admin
      .from('sessions')
      .select('reveal_payload')
      .eq('id', fx.sessionBId)
      .single()
    expect(data!.reveal_payload).toBeTruthy()
  }, 30_000)
})
