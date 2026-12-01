/**
 * The focus rules (20261201120000_focus_rules.sql): a student who leaves the
 * quiz once it has started is suspended — away past the limit, or leaving more
 * often than allowed — and an instructor can reinstate them.
 *
 * The server is the referee: these drive report_focus directly, as a phone
 * would, and check what the server decides and what it then refuses.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminClient, seed, teardown } from './harness.ts'
import type { Fixture } from './harness.ts'
import type { SessionState, TransitionAction } from '../../src/core/types.ts'

let fx: Fixture
const admin = adminClient()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeAll(async () => {
  fx = await seed()
}, 60_000)

afterAll(async () => {
  if (fx) await teardown(fx)
}, 60_000)

async function advance(action: TransitionAction, expectedFromState: SessionState) {
  const { data, error } = await fx.personas.owner.client.functions.invoke('advance_session', {
    body: { sessionId: fx.sessionBId, expectedFromState, action },
  })
  if (error) throw new Error(`${action}: ${error.message}`)
  return data as Record<string, unknown>
}

let seq = Date.now()

/** Student B reporting, as their phone would. */
async function report(event: 'left' | 'present', awayMs = 0, at = ++seq) {
  const { data, error } = await fx.personas.studentB.client.rpc('report_focus', {
    p_session_id: fx.sessionBId,
    p_event: event,
    p_seq: at,
    p_away_ms: awayMs,
  })
  if (error) throw new Error(`report_focus: ${error.message}`)
  return data as {
    ok: boolean
    active: boolean
    suspended: boolean
    reason: string | null
    leaveCount: number
    counted: boolean
    awayForMs: number | null
    graceLeftMs: number
    note: string | null
  }
}

/** Reinstating as the app does: through the Edge Function, which re-ranks. */
async function reinstate(persona: 'owner' | 'ta' | 'studentB' = 'owner') {
  const { data, error } = await fx.personas[persona].client.functions.invoke('reinstate_student', {
    body: { sessionId: fx.sessionBId, studentId: fx.studentBRosterId },
  })
  if (error) throw new Error(`reinstate_student: ${error.message}`)
  return data as { ok: boolean; error?: string; ranked?: number }
}

async function participant() {
  const { data } = await admin
    .from('session_participants')
    .select('leave_count, away_since, suspended_at, suspend_reason')
    .eq('session_id', fx.sessionBId)
    .eq('student_id', fx.studentBRosterId)
    .single()
  return data as Record<string, unknown>
}

describe('the settings', () => {
  // The fixture quiz is locked (its section A has started), so a quiz of its own.
  let quizId = ''

  beforeAll(async () => {
    const { data: base } = await admin
      .from('quizzes')
      .select('course_id, bank_version_id')
      .eq('id', fx.quizId)
      .single()
    const { data, error } = await admin
      .from('quizzes')
      .insert({ ...base, title: 'Focus settings quiz', question_count: 1 })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    quizId = data.id as string
  })

  afterAll(async () => {
    await admin.from('audit_log').delete().eq('payload->>quizId', quizId)
    await admin.from('quizzes').delete().eq('id', quizId)
  })

  const settings = (args: Record<string, unknown>) =>
    fx.personas.owner.client.rpc('update_quiz_settings', { p_quiz_id: quizId, ...args })
  const row = async () =>
    (
      await admin
        .from('quizzes')
        .select('focus_enforced, focus_away_limit_ms, focus_max_leaves, student_note')
        .eq('id', quizId)
        .single()
    ).data

  it('change the rules and the note, trimming it', async () => {
    const { data } = await settings({
      p_focus_enforced: false,
      p_focus_away_limit_ms: 15_000,
      p_focus_max_leaves: 5,
      p_student_note: '  Calculators allowed.  ',
    })
    expect(data.ok, JSON.stringify(data)).toBe(true)
    expect(await row()).toEqual({
      focus_enforced: false,
      focus_away_limit_ms: 15_000,
      focus_max_leaves: 5,
      student_note: 'Calculators allowed.',
    })
  })

  it('leave the note alone unless told to clear it', async () => {
    await settings({ p_focus_enforced: true })
    expect((await row())?.student_note).toBe('Calculators allowed.')
    await settings({ p_clear_student_note: true })
    expect((await row())?.student_note).toBeNull()
  })

  it('refuse limits outside their bounds', async () => {
    expect((await settings({ p_focus_away_limit_ms: 1000 })).error?.code).toBe('23514')
    expect((await settings({ p_focus_max_leaves: 0 })).error?.code).toBe('23514')
  })

  it('are for those who manage the course', async () => {
    const { data } = await fx.personas.studentB.client.rpc('update_quiz_settings', {
      p_quiz_id: quizId,
      p_focus_enforced: false,
    })
    expect(data).toEqual({ ok: false, error: 'ERR_FORBIDDEN' })
  })
})

describe('before the start', () => {
  it('are on by default: 10 s away, 3 leaves', async () => {
    const { data } = await admin
      .from('quizzes')
      .select('focus_enforced, focus_away_limit_ms, focus_max_leaves, student_note')
      .eq('id', fx.quizId)
      .single()
    expect(data).toEqual({
      focus_enforced: true,
      focus_away_limit_ms: 10_000,
      focus_max_leaves: 3,
      student_note: null,
    })
  })

  it('reach the phone with the note to students, as it is now', async () => {
    await admin.from('quizzes').update({ student_note: 'Calculators allowed.' }).eq('id', fx.quizId)
    expect((await report('present', 0, 0)).note).toBe('Calculators allowed.')
    await admin.from('quizzes').update({ student_note: null }).eq('id', fx.quizId)
    expect((await report('present', 0, 0)).note).toBeNull()
  })

  it('do not apply in the lobby', async () => {
    await report('left')
    const back = await report('present', 60_000)
    expect(back.active).toBe(false)
    expect(back.suspended).toBe(false)
    expect(back.leaveCount).toBe(0)
  })
})

describe('the grace period at Start', () => {
  beforeAll(async () => {
    const started = await advance('START', 'LOBBY')
    expect(started.ok, JSON.stringify(started)).toBe(true)
  })

  it('tells the phone how long it has', async () => {
    const status = await report('present', 0, 0)
    expect(status.active).toBe(true)
    expect(status.graceLeftMs).toBeGreaterThan(5_000)
    expect(status.graceLeftMs).toBeLessThanOrEqual(10_000)
  })

  it('starts the away clock at its end, so a return inside it is not a leave', async () => {
    const left = await report('left')
    expect(left.awayForMs).toBeLessThan(0)
    const back = await report('present')
    expect(back.counted).toBe(false)
    expect(back.leaveCount).toBe(0)
  })

  it("does not count the phone's own measure of time spent inside it", async () => {
    const back = await report('present', 8000)
    expect(back.counted).toBe(false)
    expect(back.suspended).toBe(false)
  })
})

describe('once the quiz has started', () => {
  beforeAll(async () => {
    // Past the grace period, as if Start were a minute ago.
    await admin
      .from('sessions')
      .update({ started_at: new Date(Date.now() - 60_000).toISOString() })
      .eq('id', fx.sessionBId)
  })

  it('a flicker of focus is not a leave', async () => {
    await report('left')
    const back = await report('present')
    expect(back.active).toBe(true)
    expect(back.counted).toBe(false)
    expect(back.leaveCount).toBe(0)
  })

  it("a return carries the phone's own measure when the leave never arrived", async () => {
    const back = await report('present', 2500)
    expect(back.counted).toBe(true)
    expect(back.leaveCount).toBe(1)
  })

  it('a report older than one already applied changes nothing', async () => {
    const stale = await report('left', 0, seq - 10)
    expect(stale.awayForMs).toBeNull()
    expect((await participant()).away_since).toBeNull()
  })

  it('reading the status with sequence 0 reports nothing', async () => {
    await report('left', 0, 0)
    expect((await participant()).away_since).toBeNull()
  })

  it('leaving more often than allowed suspends', async () => {
    await report('present', 2500)
    const third = await report('present', 2500)
    expect(third.leaveCount).toBe(3)
    expect(third.suspended).toBe(false)

    const fourth = await report('present', 2500)
    expect(fourth.suspended).toBe(true)
    expect(fourth.reason).toBe('LEFT_TOO_OFTEN')
  })

  it('a suspended student can neither answer nor keep a selection', async () => {
    const { data: q } = await fx.personas.studentB.client.rpc('get_active_question', {
      p_session_id: fx.sessionBId,
    })
    const args = {
      p_session_id: fx.sessionBId,
      p_question_id: q.questionId,
      p_option_id: q.options[0].optionId,
    }
    const submitted = await fx.personas.studentB.client.rpc('submit_answer', args)
    expect(submitted.data).toEqual({ accepted: false, reason: 'ERR_SUSPENDED' })
    const drafted = await fx.personas.studentB.client.rpc('save_answer_draft', args)
    expect(drafted.data).toEqual({ saved: false, reason: 'ERR_SUSPENDED' })
  })

  it('shows staff who is suspended and why, and shows students nothing', async () => {
    const staff = await fx.personas.ta.client.rpc('session_suspensions', { p_session_id: fx.sessionBId })
    expect(staff.data.ok).toBe(true)
    expect(staff.data.suspended).toEqual([
      expect.objectContaining({ studentId: fx.studentBRosterId, reason: 'LEFT_TOO_OFTEN' }),
    ])

    const student = await fx.personas.studentB.client.rpc('session_suspensions', {
      p_session_id: fx.sessionBId,
    })
    expect(student.data).toEqual({ ok: false, reason: 'ERR_FORBIDDEN' })
  })

  it('a student cannot reinstate themselves; whoever runs the session can', async () => {
    const self = await fx.personas.studentB.client.rpc('reinstate_student', {
      p_session_id: fx.sessionBId,
      p_student_id: fx.studentBRosterId,
    })
    expect(self.data).toEqual({ ok: false, reason: 'ERR_FORBIDDEN' })

    expect(await reinstate('studentB')).toEqual({ ok: false, error: 'ERR_FORBIDDEN' })

    const ta = await reinstate('ta')
    expect(ta.ok, JSON.stringify(ta)).toBe(true)
    expect(await participant()).toMatchObject({ leave_count: 0, suspended_at: null, suspend_reason: null })

    const { data: audit } = await admin
      .from('audit_log')
      .select('action')
      .eq('session_id', fx.sessionBId)
      .eq('action', 'session.reinstate')
    expect(audit).toHaveLength(1)
  })

  it('a reinstated student can answer again', async () => {
    const { data: q } = await fx.personas.studentB.client.rpc('get_active_question', {
      p_session_id: fx.sessionBId,
    })
    const correct = fx.correctOptionIds[fx.questionIds.indexOf(q.questionId)]!
    const submitted = await fx.personas.studentB.client.rpc('submit_answer', {
      p_session_id: fx.sessionBId,
      p_question_id: q.questionId,
      p_option_id: correct,
    })
    expect(submitted.data.accepted, JSON.stringify(submitted.data)).toBe(true)
  })

  it('a student who leaves and never comes back is suspended on time', async () => {
    // Shortened for the test; the limits are the quiz's, read at every check.
    await admin.from('quizzes').update({ focus_away_limit_ms: 3000 }).eq('id', fx.quizId)
    await report('left')
    await sleep(3300)
    const staff = await fx.personas.owner.client.rpc('session_suspensions', {
      p_session_id: fx.sessionBId,
    })
    expect(staff.data.suspended).toEqual([
      expect.objectContaining({ studentId: fx.studentBRosterId, reason: 'AWAY_TOO_LONG' }),
    ])
  })

  it("the room's answered count leaves out a suspended student", async () => {
    const { data } = await admin
      .from('session_progress')
      .select('answered_count, participants')
      .eq('session_id', fx.sessionBId)
      .single()
    expect(data).toEqual({ answered_count: 0, participants: 0 })
  })

  it('ending the session clears the counts and keeps the suspension', async () => {
    await admin
      .from('session_participants')
      .update({ leave_count: 2 })
      .eq('session_id', fx.sessionBId)
      .eq('student_id', fx.studentBRosterId)
    const closed = await advance('FORCE_CLOSE', 'QUESTION_ACTIVE')
    expect(closed.ok, JSON.stringify(closed)).toBe(true)
    const ended = await advance('END', 'SHOWING_STATS')
    expect(ended.ok, JSON.stringify(ended)).toBe(true)

    expect(await participant()).toMatchObject({
      leave_count: 0,
      away_since: null,
      suspend_reason: 'AWAY_TOO_LONG',
    })
    expect((await report('left')).active).toBe(false)
  })
})

describe('a suspended student\'s quiz does not count', () => {
  it('leaves them out of the ranking, with no result', async () => {
    expect(await participant()).toMatchObject({ suspend_reason: 'AWAY_TOO_LONG' })
    const { data } = await admin
      .from('session_participants')
      .select('session_rank, correct_count, session_marks')
      .eq('session_id', fx.sessionBId)
      .eq('student_id', fx.studentBRosterId)
      .single()
    expect(data).toEqual({ session_rank: null, correct_count: 0, session_marks: null })
  })

  it('keeps them off the leaderboard and gives them no place', async () => {
    const board = await fx.personas.owner.client.rpc('get_leaderboard_top', {
      p_session_id: fx.sessionBId,
    })
    expect(board.data).toEqual([])

    const own = await fx.personas.studentB.client.rpc('get_own_session_standing', {
      p_session_id: fx.sessionBId,
    })
    expect(own.data).toMatchObject({ ok: true, suspended: true, rank: null })
  })

  it('tells the student in their own record', async () => {
    const { data } = await fx.personas.studentB.client.rpc('my_course_history', {
      p_course_id: fx.courseId,
    })
    const row = (data.quizzes as Array<Record<string, unknown>>).find((q) => q.quiz_id === fx.quizId)
    expect(row).toMatchObject({ suspended: true, session_rank: null })
  })

  it('counts again, with the answers given before, once reinstated after the end', async () => {
    const result = await reinstate()
    expect(result.ok, JSON.stringify(result)).toBe(true)

    const { data } = await admin
      .from('session_participants')
      .select('session_rank, correct_count, suspended_at')
      .eq('session_id', fx.sessionBId)
      .eq('student_id', fx.studentBRosterId)
      .single()
    expect(data).toEqual({ session_rank: 1, correct_count: 1, suspended_at: null })

    const own = await fx.personas.studentB.client.rpc('get_own_session_standing', {
      p_session_id: fx.sessionBId,
    })
    expect(own.data).toMatchObject({ suspended: false, rank: 1, correctCount: 1 })
  })
})
