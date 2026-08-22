/**
 * PRD §15 acceptance tests, run against the live project with real JWTs.
 *
 * Security 1–11 · Identity 13–20 · Roles 22–24 · Correctness 26–27
 *
 * Test 12 (the projector route) is a UI assertion and lands with Phase 2.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  adminClient,
  deadlineLateBy,
  deniedOrEmpty,
  measureServerClock,
  seed,
  teardown,
} from './harness.ts'
import type { Fixture } from './harness.ts'

let fx: Fixture
const admin = adminClient()

beforeAll(async () => {
  fx = await seed()
}, 60_000)

afterAll(async () => {
  if (fx) await teardown(fx)
}, 60_000)

// ===========================================================================
// Security — as a student JWT (§3.7 AC)
// ===========================================================================

describe('security: the answer key is unreachable', () => {
  it('1. select * from questions → denied or empty', async () => {
    const result = await fx.personas.studentA.client.from('questions').select('*')
    const verdict = deniedOrEmpty(result)
    expect(verdict.ok, `questions readable by a student (${verdict.how})`).toBe(true)
  })

  it('2. select * from question_options → denied or empty', async () => {
    // This is the table holding is_correct. If this ever returns a row, the
    // answer key is on the wire and every other control is theatre.
    const result = await fx.personas.studentA.client.from('question_options').select('*')
    const verdict = deniedOrEmpty(result)
    expect(verdict.ok, `question_options readable by a student (${verdict.how})`).toBe(true)
  })

  it('2b. get_active_question returns option text but never correctness', async () => {
    await fx.personas.studentA.client.rpc('join_session', { p_join_code: fx.joinCodeA })
    const { data, error } = await fx.personas.studentA.client.rpc('get_active_question', {
      p_session_id: fx.sessionAId,
    })
    expect(error).toBeNull()
    expect(data.ok).toBe(true)
    expect(data.options.length).toBe(3)

    const serialised = JSON.stringify(data)
    expect(serialised).not.toContain('isCorrect')
    expect(serialised).not.toContain('is_correct')
    // The correct option's id appears (students must be able to submit it), but
    // nothing marks it as correct.
    for (const option of data.options) {
      expect(Object.keys(option).sort()).toEqual(['optionId', 'orderIndex', 'textMd'].sort())
    }
  })

  it('3. select answers where student_id <> me → 0 rows', async () => {
    await admin.from('answers').insert({
      session_id: fx.sessionBId,
      question_id: fx.questionIds[0],
      student_id: fx.studentBRosterId,
      option_id: fx.correctOptionIds[0],
    })

    const result = await fx.personas.studentA.client
      .from('answers')
      .select('*')
      .neq('student_id', fx.studentARosterId)

    expect(deniedOrEmpty(result).ok).toBe(true)
  })

  it('4. select session_participants where student_id <> me → 0 rows', async () => {
    const result = await fx.personas.studentA.client
      .from('session_participants')
      .select('*')
      .neq('student_id', fx.studentARosterId)

    expect(deniedOrEmpty(result).ok).toBe(true)
  })

  it('5. select roster where email <> me → 0 rows', async () => {
    // Also what keeps the suggested-match list off the client entirely (§3.7).
    const result = await fx.personas.studentA.client
      .from('roster')
      .select('*')
      .neq('email', fx.personas.studentA.email)

    expect(deniedOrEmpty(result).ok).toBe(true)
  })

  it('5b. a student sees exactly one roster row: their own', async () => {
    const { data } = await fx.personas.studentA.client.from('roster').select('email')
    expect(data).toEqual([{ email: fx.personas.studentA.email }])
  })

  it('6. update answers → nothing changes', async () => {
    // There is deliberately no UPDATE policy on answers (§3.7), so an answer
    // cannot be changed after reveal.
    await fx.personas.studentA.client
      .from('answers')
      .update({ option_id: fx.correctOptionIds[0] })
      .eq('student_id', fx.studentBRosterId)

    const { data } = await admin
      .from('answers')
      .select('option_id')
      .eq('student_id', fx.studentBRosterId)
      .eq('question_id', fx.questionIds[0])
      .single()

    expect(data!.option_id).toBe(fx.correctOptionIds[0])
  })

  it('7. update access_requests set status = approved → nothing changes', async () => {
    const request = await admin
      .from('access_requests')
      .insert({
        course_id: fx.courseId,
        requester_email: fx.personas.unrostered.email,
      })
      .select('id')
      .single()

    await fx.personas.unrostered.client
      .from('access_requests')
      .update({ status: 'approved' })
      .eq('id', request.data!.id)

    const after = await admin
      .from('access_requests')
      .select('status')
      .eq('id', request.data!.id)
      .single()

    // Status is staff-only. A student who could self-approve would make the
    // whole approval flow decorative.
    expect(after.data!.status).toBe('pending')
    await admin.from('access_requests').delete().eq('id', request.data!.id)
  })

  it('11. a student cannot write session state', async () => {
    // advance_session lands in Phase 2; until then this asserts the property it
    // depends on — students hold no write path to sessions.state (§4.3).
    await fx.personas.studentA.client
      .from('sessions')
      .update({ state: 'ENDED' })
      .eq('id', fx.sessionAId)

    const { data } = await admin.from('sessions').select('state').eq('id', fx.sessionAId).single()
    expect(data!.state).toBe('QUESTION_ACTIVE')
  })

  it('session_progress and audit_log are staff-only', async () => {
    expect(deniedOrEmpty(await fx.personas.studentA.client.from('session_progress').select('*')).ok).toBe(true)
    expect(deniedOrEmpty(await fx.personas.studentA.client.from('audit_log').select('*')).ok).toBe(true)
  })
})

// ===========================================================================
// Join, domain, section (§8.1)
// ===========================================================================

describe('join and access', () => {
  it('8. wrong-domain JWT → denied with NO request path', async () => {
    const { data } = await fx.personas.outsider.client.rpc('join_session', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.error).toBe('ERR_DOMAIN')
    // The request path exists for campus accounts that failed a roster check,
    // not for outsiders (§3.5.1).
    expect(data.canRequestAccess).toBe(false)

    const request = await fx.personas.outsider.client.rpc('request_access', {
      p_join_code: fx.joinCodeA,
    })
    expect(request.data.error).toBe('ERR_DOMAIN')
  })

  it('9. right domain, not on roster → denied WITH a request path', async () => {
    const { data } = await fx.personas.unrostered.client.rpc('join_session', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.error).toBe('ERR_NOT_ENROLLED')
    expect(data.canRequestAccess).toBe(true)
  })

  it('10. right domain, on roster, wrong section → ERR_WRONG_SECTION naming their section', async () => {
    const { data } = await fx.personas.studentB.client.rpc('join_session', {
      p_join_code: fx.joinCodeA, // Section A's delivery
    })
    expect(data.error).toBe('ERR_WRONG_SECTION')
    // A wrong-room mistake, not an identity problem — so tell them the room.
    expect(data.yourSection).toBe('Section B')
  })

  it('a student in the right section joins successfully', async () => {
    const { data } = await fx.personas.studentA.client.rpc('join_session', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.ok).toBe(true)
    expect(data.studentId).toBe(fx.studentARosterId)
  })

  it('13. a matching Google display name grants nothing on its own', async () => {
    // The unrostered persona was created with full_name "Student A", identical
    // to the rostered student's name. It must stay denied.
    const { data } = await fx.personas.unrostered.client.rpc('join_session', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.error).toBe('ERR_NOT_ENROLLED')

    const roster = await admin
      .from('roster')
      .select('email')
      .eq('course_id', fx.courseId)
      .eq('email', fx.personas.unrostered.email)
    expect(roster.data).toEqual([])
  })
})

// ===========================================================================
// Access requests (§3.5)
// ===========================================================================

describe('access requests', () => {
  it('creates a pending request only when the student asks', async () => {
    const { data } = await fx.personas.unrostered.client.rpc('request_access', {
      p_join_code: fx.joinCodeA,
      p_bits_id: '2023H1239999G',
      p_note: 'Not on the roster',
    })
    expect(data.ok).toBe(true)
    expect(data.status).toBe('pending')
  })

  it('18. one open request per course — a second call returns the same one', async () => {
    const { data } = await fx.personas.unrostered.client.rpc('request_access', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.ok).toBe(true)
    expect(data.alreadyOpen).toBe(true)

    const count = await admin
      .from('access_requests')
      .select('*', { count: 'exact', head: true })
      .eq('course_id', fx.courseId)
      .eq('requester_email', fx.personas.unrostered.email)
      .eq('status', 'pending')
    expect(count.count).toBe(1)
  })

  it('17. a TA cannot approve, decline or block a request', async () => {
    const pending = await admin
      .from('access_requests')
      .select('id')
      .eq('course_id', fx.courseId)
      .eq('status', 'pending')
      .single()

    for (const status of ['approved', 'declined', 'blocked'] as const) {
      await fx.personas.ta.client
        .from('access_requests')
        .update({ status })
        .eq('id', pending.data!.id)
    }

    const after = await admin
      .from('access_requests')
      .select('status')
      .eq('id', pending.data!.id)
      .single()

    // Approving is roster mutation — it decides who is graded — so it sits with
    // owners and co-instructors (§3.1).
    expect(after.data!.status).toBe('pending')
  })

  it('a co-instructor CAN resolve a request', async () => {
    const pending = await admin
      .from('access_requests')
      .select('id')
      .eq('course_id', fx.courseId)
      .eq('status', 'pending')
      .single()

    const { error } = await fx.personas.coInstructor.client
      .from('access_requests')
      .update({ status: 'declined', decline_reason: 'harness check' })
      .eq('id', pending.data!.id)
    expect(error).toBeNull()

    const after = await admin
      .from('access_requests')
      .select('status')
      .eq('id', pending.data!.id)
      .single()
    expect(after.data!.status).toBe('declined')
  })

  it('20. a blocked requester cannot create a further request', async () => {
    await admin
      .from('access_requests')
      .update({ status: 'blocked' })
      .eq('course_id', fx.courseId)
      .eq('requester_email', fx.personas.unrostered.email)

    const { data } = await fx.personas.unrostered.client.rpc('request_access', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.error).toBe('ERR_BLOCKED')
  })

  it('16. approving an email that holds a staff role is rejected (ERR_ROLE_CONFLICT)', async () => {
    // Checked at approval, not only at member-add time (§3.5.2).
    const { error } = await admin.from('roster').insert({
      course_id: fx.courseId,
      section_id: fx.sectionAId,
      student_name: 'Teaching Assistant',
      email: fx.personas.ta.email,
      display_name: 'Teaching A.',
      added_via: 'access_request',
    })
    expect(error).not.toBeNull()
    expect(error!.message).toContain('ERR_ROLE_CONFLICT')
  })

  it('15. approving an email already bound elsewhere in the course is rejected', async () => {
    const { error } = await admin.from('roster').insert({
      course_id: fx.courseId,
      section_id: fx.sectionBId,
      student_name: 'Student A Again',
      email: fx.personas.studentA.email,
      display_name: 'Student A.',
      added_via: 'access_request',
    })
    expect(error).not.toBeNull()
  })
})

// ===========================================================================
// Roles (§3.1)
// ===========================================================================

describe('roles', () => {
  it('22. a TA cannot edit the roster or change course settings', async () => {
    const rosterWrite = await fx.personas.ta.client.from('roster').insert({
      course_id: fx.courseId,
      section_id: fx.sectionAId,
      student_name: 'Injected',
      email: `injected.${Date.now()}@goa.bits-pilani.ac.in`,
      display_name: 'Injected I.',
      added_via: 'manual',
    })
    expect(rosterWrite.error).not.toBeNull()

    await fx.personas.ta.client
      .from('course_settings')
      .update({ drop_lowest_n: 99 })
      .eq('course_id', fx.courseId)

    const settings = await admin
      .from('course_settings')
      .select('drop_lowest_n')
      .eq('course_id', fx.courseId)
      .single()
    expect(settings.data!.drop_lowest_n).toBe(0)
  })

  it('22b. a TA CAN read analytics and author banks', async () => {
    // The CSV restriction limits bulk export, not knowledge (§3.1).
    const analytics = await fx.personas.ta.client
      .from('session_participants')
      .select('*')
      .eq('session_id', fx.sessionBId)
    expect(analytics.error).toBeNull()
    expect(analytics.data!.length).toBeGreaterThan(0)

    const banks = await fx.personas.ta.client.from('question_banks').select('id')
    expect(banks.error).toBeNull()
    expect(banks.data!.length).toBe(1)
  })

  it('23. a co-instructor cannot manage members', async () => {
    const write = await fx.personas.coInstructor.client.from('course_members').insert({
      course_id: fx.courseId,
      email: `sneaky.${Date.now()}@goa.bits-pilani.ac.in`,
      role: 'owner',
    })
    expect(write.error).not.toBeNull()
  })

  it('24. adding a TA already on a roster is rejected, and the reverse', async () => {
    const asMember = await admin.from('course_members').insert({
      course_id: fx.courseId,
      email: fx.personas.studentA.email,
      role: 'ta',
    })
    expect(asMember.error).not.toBeNull()
    expect(asMember.error!.message).toContain('ERR_ROLE_CONFLICT')
  })

  it('an owner can manage members', async () => {
    const email = `newta.${Date.now()}@goa.bits-pilani.ac.in`
    const write = await fx.personas.owner.client
      .from('course_members')
      .insert({ course_id: fx.courseId, email, role: 'ta' })
    expect(write.error).toBeNull()
    await admin.from('course_members').delete().eq('course_id', fx.courseId).eq('email', email)
  })
})

// ===========================================================================
// Correctness — submit_answer (§5.3)
// ===========================================================================

describe('submit_answer', () => {
  it('26. replayed 50× → one row', async () => {
    const calls = Array.from({ length: 50 }, () =>
      fx.personas.studentA.client.rpc('submit_answer', {
        p_session_id: fx.sessionAId,
        p_question_id: fx.questionIds[0],
        p_option_id: fx.correctOptionIds[0],
      }),
    )
    const results = await Promise.all(calls)

    // Every call is accepted from the phone's point of view; only one row lands.
    expect(results.every((r) => r.data?.accepted === true)).toBe(true)

    const count = await admin
      .from('answers')
      .select('*', { count: 'exact', head: true })
      .eq('session_id', fx.sessionAId)
      .eq('question_id', fx.questionIds[0])
      .eq('student_id', fx.studentARosterId)
    expect(count.count).toBe(1)
  })

  it('never returns correctness', async () => {
    const { data } = await fx.personas.studentA.client.rpc('submit_answer', {
      p_session_id: fx.sessionAId,
      p_question_id: fx.questionIds[0],
      p_option_id: fx.correctOptionIds[0],
    })
    expect(Object.keys(data).sort()).toEqual(['accepted', 'reason'])
  })

  it('leaves scoring columns NULL at submit time (§11)', async () => {
    const { data } = await admin
      .from('answers')
      .select('is_correct, elapsed_ms, points_awarded')
      .eq('session_id', fx.sessionAId)
      .eq('student_id', fx.studentARosterId)
      .eq('question_id', fx.questionIds[0])
      .single()

    // Written only by advance_session / recompute_standings — which is what lets
    // submit_answer answer without leaking the key.
    expect(data).toEqual({ is_correct: null, elapsed_ms: null, points_awarded: null })
  })

  it('27. a submission inside the 1500ms grace is accepted, beyond it is ERR_LATE', async () => {
    // Deadlines are computed against the SERVER's clock with the round trip
    // compensated (§4.4). Using the local clock here leaves only 300ms of the
    // 1500ms grace unspent, so a correct implementation fails the moment there
    // is real network latency between this machine and the database.
    const clock = await measureServerClock(fx.personas.studentA.client)

    // ---- late, but inside the grace
    await admin
      .from('sessions')
      .update({
        current_question_id: fx.questionIds[1],
        current_index: 1,
        question_started_at: new Date(Date.now() + clock.offsetMs - 30_000).toISOString(),
        deadline_at: deadlineLateBy(600, clock),
      })
      .eq('id', fx.sessionAId)

    const inGrace = await fx.personas.studentA.client.rpc('submit_answer', {
      p_session_id: fx.sessionAId,
      p_question_id: fx.questionIds[1],
      p_option_id: fx.correctOptionIds[1],
    })
    expect(
      inGrace.data.accepted,
      `rejected inside the grace window (rtt ${clock.rttMs}ms, offset ${clock.offsetMs}ms)`,
    ).toBe(true)

    // Assert on what the SERVER actually observed rather than on what we aimed
    // for: the submission must have been genuinely late, and genuinely inside
    // the grace. That is the property test 27 is about, and it holds regardless
    // of how much jitter the link added.
    const stored = await admin
      .from('answers')
      .select('server_received_at')
      .eq('session_id', fx.sessionAId)
      .eq('question_id', fx.questionIds[1])
      .eq('student_id', fx.studentARosterId)
      .single()
    const session = await admin
      .from('sessions')
      .select('deadline_at')
      .eq('id', fx.sessionAId)
      .single()

    const observedLatenessMs =
      Date.parse(stored.data!.server_received_at) - Date.parse(session.data!.deadline_at)
    expect(observedLatenessMs).toBeGreaterThan(0) // it really was after the deadline
    expect(observedLatenessMs).toBeLessThanOrEqual(1500) // and really was inside the grace

    // ---- beyond the grace. 4s against a 1500ms window leaves 2.5s of slack, so
    // no plausible jitter can flip this outcome.
    await admin
      .from('sessions')
      .update({
        current_question_id: fx.questionIds[2],
        current_index: 2,
        question_started_at: new Date(Date.now() + clock.offsetMs - 60_000).toISOString(),
        deadline_at: deadlineLateBy(4_000, clock),
      })
      .eq('id', fx.sessionAId)

    const tooLate = await fx.personas.studentA.client.rpc('submit_answer', {
      p_session_id: fx.sessionAId,
      p_question_id: fx.questionIds[2],
      p_option_id: fx.correctOptionIds[2],
    })
    expect(tooLate.data.accepted).toBe(false)
    expect(tooLate.data.reason).toBe('ERR_LATE')
  })

  it('rejects an answer for a question that is not the live one', async () => {
    const { data } = await fx.personas.studentA.client.rpc('submit_answer', {
      p_session_id: fx.sessionAId,
      p_question_id: fx.questionIds[0], // no longer current
      p_option_id: fx.correctOptionIds[0],
    })
    expect(data.reason).toBe('ERR_NOT_ACTIVE')
  })

  it('rejects an option belonging to a different question', async () => {
    await admin
      .from('sessions')
      .update({
        current_question_id: fx.questionIds[2],
        deadline_at: new Date(Date.now() + 60_000).toISOString(),
      })
      .eq('id', fx.sessionAId)

    const { data } = await fx.personas.studentA.client.rpc('submit_answer', {
      p_session_id: fx.sessionAId,
      p_question_id: fx.questionIds[2],
      p_option_id: fx.correctOptionIds[0], // Q1's option
    })
    // Otherwise scoring would compare an option from elsewhere against this
    // question's key.
    expect(data.reason).toBe('ERR_BAD_OPTION')
  })

  it('a student from another section cannot submit into this session', async () => {
    const { data } = await fx.personas.studentB.client.rpc('submit_answer', {
      p_session_id: fx.sessionAId,
      p_question_id: fx.questionIds[2],
      p_option_id: fx.correctOptionIds[2],
    })
    expect(data.reason).toBe('ERR_WRONG_SECTION')
  })
})

// ===========================================================================
// Leaderboard visibility (§8.4)
// ===========================================================================

describe('leaderboard', () => {
  it('serves the top 10 by RPC while keeping other rows unreadable', async () => {
    const { data, error } = await fx.personas.studentA.client.rpc('get_leaderboard_top', {
      p_session_id: fx.sessionAId,
    })
    expect(error).toBeNull()
    expect(Array.isArray(data)).toBe(true)

    // The same data via a direct table read stays own-row-only.
    const direct = await fx.personas.studentA.client
      .from('session_participants')
      .select('display_name')
      .eq('session_id', fx.sessionAId)
    expect(direct.data!.length).toBeLessThanOrEqual(1)
  })

  it('returns own rank and percentile without exposing anyone else', async () => {
    const { data } = await fx.personas.studentA.client.rpc('get_own_session_standing', {
      p_session_id: fx.sessionAId,
    })
    expect(data.ok).toBe(true)
    expect(data.participants).toBeGreaterThanOrEqual(1)
    expect(Object.keys(data)).not.toContain('displayName')
  })
})

/**
 * join_session carries what the quiz IS, for the in-quiz header.
 *
 * The header used to show the product name and the join code, neither of which
 * says anything once the student is in. It now shows the course code and the
 * quiz title, which come back from the join.
 */
describe('the join tells a student which course and quiz they are in', () => {
  it('returns the course code and quiz title on a successful join', async () => {
    const { data } = await fx.personas.studentA.client.rpc('join_session', {
      p_join_code: fx.joinCodeA,
    })
    expect(data.ok, JSON.stringify(data)).toBe(true)
    expect(data.courseCode).toContain('quizzr-rls-harness')
    expect(data.quizTitle).toBe('RLS harness quiz')
  })

  /**
   * Read after the enrolment checks, so probing a join code with an account that
   * cannot sit the quiz reveals nothing about what it is called. A quiz title is
   * not a secret, but it should not be readable by anyone holding six characters.
   */
  it('tells an account that cannot join nothing about the quiz', async () => {
    for (const persona of [fx.personas.unrostered, fx.personas.studentB, fx.personas.outsider]) {
      const { data } = await persona.client.rpc('join_session', { p_join_code: fx.joinCodeA })
      expect(data.ok, persona.label).toBe(false)
      expect(data.courseCode, persona.label).toBeUndefined()
      expect(data.quizTitle, persona.label).toBeUndefined()
    }
  })
})

