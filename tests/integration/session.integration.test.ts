/**
 * The live session lifecycle through advance_session (PRD §4, §5, §6).
 *
 * Covers acceptance tests 11, 28, 31, 39 and 44 against the real function, plus
 * the reveal payload contract of §5.5 and the marks denominator of §6.3.
 *
 * These run the state machine end to end rather than in isolation: the unit
 * tests already prove the reducer, and what can still go wrong is the wiring
 * between it, the snapshots, and the scoring writes.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminClient, anonClient, deniedOrEmpty, seed, teardown } from './harness.ts'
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

/** Drives the session as the owner, the way the control panel does. */
async function advance(
  action: TransitionAction,
  expectedFromState: SessionState,
  persona: 'owner' | 'ta' | 'studentA' = 'owner',
): Promise<Record<string, unknown>> {
  const client = fx.personas[persona].client
  const { data, error } = await client.functions.invoke('advance_session', {
    body: { sessionId: fx.sessionBId, expectedFromState, action },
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

async function sessionRow() {
  const { data } = await admin.from('sessions').select('*').eq('id', fx.sessionBId).single()
  return data as Record<string, unknown>
}

describe('who may drive a session', () => {
  it('11. a student calling advance_session is refused', async () => {
    const result = await advance('START', 'LOBBY', 'studentA')
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ERR_FORBIDDEN')

    // And nothing moved.
    expect((await sessionRow()).state).toBe('LOBBY')
  })

  it('a TA may run the session (§3.1)', async () => {
    // Section B's session is in LOBBY from the harness seed.
    const result = await advance('START', 'LOBBY', 'ta')
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.state).toBe('QUESTION_ACTIVE')
  })
})

describe('opening a question', () => {
  it('sets an absolute deadline from the frozen snapshot, not the live bank', async () => {
    const row = await sessionRow()
    expect(row.state).toBe('QUESTION_ACTIVE')
    expect(row.current_index).toBe(0)
    expect(row.current_question_id).toBe(fx.questionIds[0])

    // The harness snapshots carry a 45s limit.
    const span = Date.parse(row.deadline_at as string) - Date.parse(row.question_started_at as string)
    expect(span).toBe(45_000)
  })

  it('marks the question as started, which is what makes it count in the denominator', async () => {
    const { data } = await admin
      .from('session_questions')
      .select('started_at')
      .eq('session_id', fx.sessionBId)
      .eq('question_id', fx.questionIds[0])
      .single()
    expect(data!.started_at).not.toBeNull()
  })
})

describe('44. optimistic concurrency', () => {
  it('a second identical transition gets ERR_STALE_STATE, and nothing is skipped', async () => {
    // The double-clicked "Start": the caller still believes it is in LOBBY.
    const result = await advance('START', 'LOBBY')
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ERR_STALE_STATE')

    const row = await sessionRow()
    expect(row.current_index).toBe(0) // still question 1, not skipped to 2
  })

  it('rejects an action the current state does not allow', async () => {
    const result = await advance('RESUME', 'QUESTION_ACTIVE')
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ERR_ILLEGAL_TRANSITION')
  })
})

describe('closing a question', () => {
  it('scores the answers on close, never at submit time', async () => {
    // One correct answer, submitted through the real RPC.
    const submitted = await fx.personas.studentB.client.rpc('submit_answer', {
      p_session_id: fx.sessionBId,
      p_question_id: fx.questionIds[0],
      p_option_id: fx.correctOptionIds[0],
    })
    expect(submitted.data.accepted).toBe(true)

    // Before the close, the scoring columns are NULL (§11).
    const before = await admin
      .from('answers')
      .select('is_correct, points_awarded')
      .eq('session_id', fx.sessionBId)
      .eq('question_id', fx.questionIds[0])
      .eq('student_id', fx.studentBRosterId)
      .single()
    expect(before.data).toEqual({ is_correct: null, points_awarded: null })

    const result = await advance('FORCE_CLOSE', 'QUESTION_ACTIVE')
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.state).toBe('SHOWING_STATS')

    const after = await admin
      .from('answers')
      .select('is_correct, points_awarded, elapsed_ms, scored_at')
      .eq('session_id', fx.sessionBId)
      .eq('question_id', fx.questionIds[0])
      .eq('student_id', fx.studentBRosterId)
      .single()

    expect(after.data!.is_correct).toBe(true)
    expect(after.data!.scored_at).not.toBeNull()
    // Answered promptly against a 45s limit, so close to the full 1000.
    expect(after.data!.points_awarded).toBeGreaterThan(900)
    expect(after.data!.points_awarded).toBeLessThanOrEqual(1000)
  })

  it('writes a reveal payload that names no student (§5.5)', async () => {
    const row = await sessionRow()
    const payload = row.reveal_payload as Record<string, unknown>

    expect(payload).toBeTruthy()
    expect(payload.questionId).toBe(fx.questionIds[0])
    expect(payload.correctOptionIds).toEqual([fx.correctOptionIds[0]])
    expect(payload.answered).toBe(1)
    expect(payload.voided).toBe(false)

    // The distribution counts options, not people. No identifier of any student
    // may appear anywhere in it.
    const serialised = JSON.stringify(payload)
    expect(serialised).not.toContain(fx.studentBRosterId)
    expect(serialised).not.toContain(fx.personas.studentB.email)

    // A whitelist, not a blacklist: anything new added to this payload has to
    // be justified here, because this is the one write that exposes correctness.
    //
    // explanationMd: the author's explanation of the answer. It names no student,
    // and it rides here precisely because this payload is written only once the
    // question has closed — so it reaches the phones with the answer, never
    // before (null when the author wrote none).
    expect(Object.keys(payload).sort()).toEqual(
      [
        'answered',
        'correctOptionIds',
        'distribution',
        'explanationMd',
        'options',
        'participants',
        'questionId',
        'textMd',
        'voided',
      ].sort(),
    )

    // The question comes back after the close, for the stats screen. It is
    // withheld from students only WHILE the question is open, so that a shared
    // join code is not enough to sit the quiz — see get_active_question.
    expect(payload.textMd).toContain('Q1:')

    // The options travel so the reveal can name them after a reload. They must
    // carry the text and nothing else — correctness stays in correctOptionIds,
    // which is the single field §5.5 permits and only once the question closed.
    const options = payload.options as Array<Record<string, unknown>>
    expect(options).toHaveLength(3)
    for (const option of options) {
      expect(Object.keys(option).sort()).toEqual(['optionId', 'orderIndex', 'textMd'].sort())
    }
    expect(JSON.stringify(options)).not.toMatch(/isCorrect|is_correct/)

    // And they are the delivered snapshot's options, in canonical order.
    expect(options.map((o) => o.orderIndex)).toEqual([0, 1, 2])
    expect(options.some((o) => o.optionId === fx.correctOptionIds[0])).toBe(true)
  })

  it('is idempotent: a watchdog close racing the dashboard is not an error', async () => {
    // Both propose the close; the loser must be told "already done", not "failed".
    const result = await advance('FORCE_CLOSE', 'SHOWING_STATS')
    expect(result.ok).toBe(true)
    expect(result.idempotent).toBe(true)
  })

  it('ranks the session, counting time over correct answers only (§6.2)', async () => {
    const { data } = await admin
      .from('session_participants')
      .select('display_name, student_id, correct_count, total_points, total_time_ms, session_rank')
      .eq('session_id', fx.sessionBId)
      .order('session_rank')

    const answered = data!.find((p) => p.correct_count === 1)!
    expect(answered.total_points).toBeGreaterThan(900)
    expect(answered.session_rank).toBe(1)

    // The correct answerer's accumulated time is exactly their elapsed time on
    // that question. Note this can legitimately be 0: an answer inside the
    // 300ms latency grace clamps to zero elapsed, which is why asserting
    // "greater than zero" here would be asserting that the student was slow.
    const answer = await admin
      .from('answers')
      .select('elapsed_ms')
      .eq('session_id', fx.sessionBId)
      .eq('student_id', answered.student_id)
      .eq('question_id', fx.questionIds[0])
      .single()
    expect(answered.total_time_ms).toBe(answer.data!.elapsed_ms)

    // The property that matters: nobody without a correct answer accrues time.
    for (const p of data ?? []) {
      if (p.correct_count === 0) expect(p.total_time_ms).toBe(0)
    }
  })
})

describe('28. a client cannot supply a timestamp at all', () => {
  it('submit_answer has no parameter for one', async () => {
    // The strongest form of "a forged early timestamp changes nothing" is that
    // there is nowhere to put one: server_received_at is set inside the
    // function. Passing one is a signature mismatch, not a value that gets
    // ignored somewhere downstream.
    const { error } = await fx.personas.studentA.client.rpc('submit_answer', {
      p_session_id: fx.sessionBId,
      p_question_id: fx.questionIds[0],
      p_option_id: fx.correctOptionIds[0],
      p_server_received_at: new Date(0).toISOString(),
    } as never)
    expect(error).not.toBeNull()
    expect(error!.message).toMatch(/function|argument|schema/i)

    // And the column is only ever written by the server.
    const stored = await admin
      .from('answers')
      .select('server_received_at')
      .eq('session_id', fx.sessionBId)
      .eq('question_id', fx.questionIds[0])
      .maybeSingle()
    if (stored.data) {
      expect(Date.parse(stored.data.server_received_at as string)).toBeGreaterThan(
        Date.now() - 10 * 60 * 1000,
      )
    }
  })
})

describe('39 / §6.3 — the marks denominator', () => {
  it('counts only questions actually delivered, not every question loaded', async () => {
    // The session holds three questions; exactly one has been delivered. Ending
    // here must mark out of 1, not out of 3 — otherwise a session ended early
    // scores students on questions nobody was asked.
    await admin
      .from('course_settings')
      .update({ per_quiz_marks_enabled: true, per_quiz_max_marks: 10 })
      .eq('course_id', fx.courseId)

    const ended = await advance('END', 'SHOWING_STATS')
    expect(ended.ok, JSON.stringify(ended)).toBe(true)
    expect(ended.state).toBe('ENDED')

    const { data } = await admin
      .from('session_participants')
      .select('correct_count, session_marks')
      .eq('session_id', fx.sessionBId)
      .eq('student_id', fx.studentBRosterId)
      .single()

    expect(data!.correct_count).toBe(1)
    // 1 of 1 delivered × 10 = 10. Were the denominator 3, this would be 3.33.
    expect(Number(data!.session_marks)).toBe(10)
  })

  it('marks ignore speed entirely', async () => {
    // Everyone with the same correct count gets the same marks regardless of
    // points, which differ by speed.
    const { data } = await admin
      .from('session_participants')
      .select('correct_count, total_points, session_marks')
      .eq('session_id', fx.sessionBId)

    const groups = new Map<number, Set<number>>()
    for (const p of data ?? []) {
      const set = groups.get(p.correct_count) ?? new Set<number>()
      set.add(Number(p.session_marks))
      groups.set(p.correct_count, set)
    }
    for (const [correct, marks] of groups) {
      expect(marks.size, `correct_count ${correct} produced ${marks.size} different marks`).toBe(1)
    }
  })
})

describe('ending a session', () => {
  it('is terminal — nothing further applies', async () => {
    const result = await advance('NEXT', 'ENDED')
    expect(result.ok).toBe(false)
    expect(result.error).toBe('ERR_ILLEGAL_TRANSITION')
  })

  it('marks the quiz in_progress while another section is still open (§7.2)', async () => {
    // Section A's session is still QUESTION_ACTIVE from the harness seed, so the
    // quiz must not be complete yet.
    const { data } = await admin.from('quizzes').select('state').eq('id', fx.quizId).single()
    expect(data!.state).toBe('in_progress')
  })
})

/**
 * my_session_answers — a student reading back their own answers so the reveal
 * verdict survives a reload.
 *
 * Driven through admin inserts rather than session transitions, so it asserts
 * the function's contract and not the order this file happens to run in.
 */
describe('a student reads back only their own answers', () => {
  const questionId = () => fx.questionIds[2]

  afterAll(async () => {
    await admin
      .from('answers')
      .delete()
      .eq('session_id', fx.sessionAId)
      .eq('question_id', questionId())
  })

  it('returns the chosen option but withholds correctness until scoring', async () => {
    const inserted = await admin.from('answers').insert({
      session_id: fx.sessionAId,
      question_id: questionId(),
      student_id: fx.studentARosterId,
      option_id: fx.correctOptionIds[2],
    })
    expect(inserted.error).toBeNull()

    const { data, error } = await fx.personas.studentA.client.rpc('my_session_answers', {
      p_session_id: fx.sessionAId,
    })
    expect(error).toBeNull()

    const row = (data as Array<Record<string, unknown>>).find(
      (r) => r.question_id === questionId(),
    )
    expect(row, JSON.stringify(data)).toBeDefined()
    // Their own choice comes back — it tells them nothing they did not do.
    expect(row!.option_id).toBe(fx.correctOptionIds[2])
    // But not whether it was right. The question has not been scored, and this
    // must not become a way to find out early.
    expect(row!.is_correct).toBeNull()
    expect(row!.points_awarded).toBeNull()
  })

  it('returns correctness once the answer has been scored', async () => {
    await admin
      .from('answers')
      .update({ is_correct: true, points_awarded: 875, scored_at: new Date().toISOString() })
      .eq('session_id', fx.sessionAId)
      .eq('question_id', questionId())
      .eq('student_id', fx.studentARosterId)

    const { data } = await fx.personas.studentA.client.rpc('my_session_answers', {
      p_session_id: fx.sessionAId,
    })
    const row = (data as Array<Record<string, unknown>>).find(
      (r) => r.question_id === questionId(),
    )
    expect(row!.is_correct).toBe(true)
    expect(row!.points_awarded).toBe(875)
  })

  it('shows one student nothing of another\'s, in the same course', async () => {
    // Student B is on the same course, so the roster lookup succeeds for them —
    // and still returns none of A's rows. There is no parameter naming a
    // student, so this is the only shape the answer can take.
    const { data } = await fx.personas.studentB.client.rpc('my_session_answers', {
      p_session_id: fx.sessionAId,
    })
    const rows = (data ?? []) as Array<Record<string, unknown>>
    expect(rows.some((r) => r.question_id === questionId())).toBe(false)
  })

  it('returns nothing to an account that is not on the roster', async () => {
    for (const persona of [fx.personas.unrostered, fx.personas.outsider]) {
      const { data } = await persona.client.rpc('my_session_answers', {
        p_session_id: fx.sessionAId,
      })
      expect(data ?? [], persona.label).toEqual([])
    }
  })

  it('does not let a signed-out client call it at all', async () => {
    const { error } = await anonClient().rpc('my_session_answers', {
      p_session_id: fx.sessionAId,
    })
    expect(error).not.toBeNull()
  })
})

/**
 * The leaderboard denominator.
 *
 * "correct out of total" is only meaningful if `total` means what §6.3 means by
 * it: questions actually DELIVERED, and not voided. Getting this wrong is quiet
 * — the board still renders, it just marks students out of questions nobody was
 * asked.
 */
describe('the leaderboard reports correct out of delivered', () => {
  it('counts only questions that were started', async () => {
    // The harness seeds three questions into session A and starts exactly one.
    const delivered = await fx.personas.studentA.client.rpc('session_delivered_count', {
      p_session_id: fx.sessionAId,
    })
    expect(delivered.error).toBeNull()
    expect(delivered.data).toBe(1)
  })

  it('drops a voided question out of the denominator, not just the numerator', async () => {
    // §6.6's own wording to students: "it scores nothing, and it does not count
    // in the total either".
    await admin
      .from('session_questions')
      .update({ voided_at: new Date().toISOString(), void_reason: 'denominator test' })
      .eq('session_id', fx.sessionAId)
      .eq('question_id', fx.questionIds[0])

    const after = await fx.personas.studentA.client.rpc('session_delivered_count', {
      p_session_id: fx.sessionAId,
    })
    expect(after.data).toBe(0)

    await admin
      .from('session_questions')
      .update({ voided_at: null, void_reason: null })
      .eq('session_id', fx.sessionAId)
      .eq('question_id', fx.questionIds[0])
  })

  it('reports the denominator alongside every leaderboard row', async () => {
    const { data, error } = await fx.personas.studentA.client.rpc('get_leaderboard_top', {
      p_session_id: fx.sessionAId,
    })
    expect(error).toBeNull()

    const rows = (data ?? []) as Array<Record<string, unknown>>
    for (const row of rows) {
      expect(row.delivered_count).toBe(1)
      // Correct can never exceed what was asked.
      expect(row.correct_count as number).toBeLessThanOrEqual(row.delivered_count as number)
    }
  })

  it('reports it on an own-standing lookup too', async () => {
    const { data } = await fx.personas.studentB.client.rpc('get_own_session_standing', {
      p_session_id: fx.sessionBId,
    })
    const standing = data as Record<string, unknown>
    expect(standing.ok).toBe(true)
    expect(standing).toHaveProperty('deliveredCount')
    expect(typeof standing.deliveredCount).toBe('number')
  })

  it('still ranks by points, which is what the ordering is for (§5.1)', async () => {
    const { data } = await fx.personas.studentA.client.rpc('get_leaderboard_top', {
      p_session_id: fx.sessionAId,
    })
    const rows = (data ?? []) as Array<Record<string, unknown>>
    // Points are still returned and still drive the order, even though the
    // screens no longer print them.
    for (const row of rows) expect(row).toHaveProperty('total_points')
    const points = rows.map((r) => r.total_points as number)
    expect([...points].sort((a, b) => b - a)).toEqual(points)
  })
})

/**
 * The question text is not sent to students while the question is open.
 *
 * The point of the split is attendance: a shared join code should deliver four
 * options and nothing to apply them to. That only holds if the text is withheld
 * at the source, so this asserts the RPC response rather than the rendering — a
 * client-side omission would leave it one devtools panel away.
 */
describe('the question text stays in the room', () => {
  it('withholds it from a student, while still serving the options', async () => {
    const { data } = await fx.personas.studentA.client.rpc('get_active_question', {
      p_session_id: fx.sessionAId,
    })
    expect(data.ok, JSON.stringify(data)).toBe(true)
    expect(data.textMd).toBeNull()

    // Everything needed to answer still arrives.
    expect(data.options).toHaveLength(3)
    expect(data.questionId).toBe(fx.questionIds[0])
    expect(data.deadlineAt).not.toBeNull()
    expect(data.timeLimitMs).toBeGreaterThan(0)

    // And no copy of it is hiding elsewhere in the response.
    expect(JSON.stringify(data)).not.toContain('Q1:')
  })

  it('serves it to staff, who have to run the quiz and drive the projector', async () => {
    for (const persona of [fx.personas.owner, fx.personas.ta]) {
      const { data } = await persona.client.rpc('get_active_question', {
        p_session_id: fx.sessionAId,
      })
      expect(data.ok, `${persona.label}: ${JSON.stringify(data)}`).toBe(true)
      expect(data.textMd, persona.label).toContain('Q1:')
    }
  })

  it('gives a student no other path to it', async () => {
    // session_questions holds the snapshot the projector renders. If a student
    // could read that, withholding it from the RPC would be decoration.
    const direct = await fx.personas.studentA.client
      .from('session_questions')
      .select('snapshot')
      .eq('session_id', fx.sessionAId)
    expect(deniedOrEmpty(direct).ok, deniedOrEmpty(direct).how).toBe(true)

    // Nor from the questions table itself.
    const bank = await fx.personas.studentA.client
      .from('questions')
      .select('text_md')
      .eq('id', fx.questionIds[0])
    expect(deniedOrEmpty(bank).ok, deniedOrEmpty(bank).how).toBe(true)
  })

  it('returns it in the reveal payload once the question has closed', async () => {
    // After the close the reason to withhold it is gone, and the stats screen
    // needs it to be readable at all.
    const row = await admin
      .from('sessions')
      .select('reveal_payload')
      .eq('id', fx.sessionBId)
      .single()
    const payload = row.data!.reveal_payload as Record<string, unknown> | null
    if (payload) expect(payload.textMd).toContain('Q1:')
  })
})

/**
 * Locking entry.
 *
 * The whole point is the asymmetry: new students are turned away, but a student
 * who had already joined gets back in after their phone drops. If that exemption
 * fails, a locked quiz silently ejects anyone who loses signal — which is the
 * runbook's P0, "a student who could not answer a question they were present
 * for". So it is asserted from both sides.
 */
describe('entry lock', () => {
  // An earlier block in this file ENDS this session, and the terminal-state
  // check correctly runs before the lock check — so reopen it here rather than
  // depending on where in the file this lands. Restored afterwards so nothing
  // added later inherits a resurrected session.
  let stateBefore: string | null = null

  beforeAll(async () => {
    const row = await admin.from('sessions').select('state').eq('id', fx.sessionBId).single()
    stateBefore = row.data!.state as string
    await admin
      .from('sessions')
      .update({ state: 'LOBBY', ended_at: null })
      .eq('id', fx.sessionBId)
  })

  afterAll(async () => {
    await admin
      .from('sessions')
      .update({ entry_locked_at: null, entry_locked_by: null, state: stateBefore })
      .eq('id', fx.sessionBId)
  })

  it('is off by default', async () => {
    const row = await admin
      .from('sessions')
      .select('entry_locked_at')
      .eq('id', fx.sessionBId)
      .single()
    expect(row.data!.entry_locked_at).toBeNull()
  })

  it('lets a TA lock it — running the session includes stopping strangers joining', async () => {
    const { data } = await fx.personas.ta.client.rpc('set_session_entry_lock', {
      p_session_id: fx.sessionBId,
      p_locked: true,
    })
    expect(data.ok, JSON.stringify(data)).toBe(true)
    expect(data.locked).toBe(true)
  })

  it('refuses a student with no capability', async () => {
    const { data } = await fx.personas.studentA.client.rpc('set_session_entry_lock', {
      p_session_id: fx.sessionBId,
      p_locked: false,
    })
    expect(data.ok).toBe(false)
    expect(data.error).toBe('ERR_FORBIDDEN')

    // And it really did not change.
    const row = await admin
      .from('sessions')
      .select('entry_locked_at')
      .eq('id', fx.sessionBId)
      .single()
    expect(row.data!.entry_locked_at).not.toBeNull()
  })

  it('keeps the original timestamp when locked twice', async () => {
    const before = await admin
      .from('sessions')
      .select('entry_locked_at')
      .eq('id', fx.sessionBId)
      .single()

    await fx.personas.owner.client.rpc('set_session_entry_lock', {
      p_session_id: fx.sessionBId,
      p_locked: true,
    })

    const after = await admin
      .from('sessions')
      .select('entry_locked_at')
      .eq('id', fx.sessionBId)
      .single()
    // The moment the room closed, not the moment somebody tapped again.
    expect(after.data!.entry_locked_at).toBe(before.data!.entry_locked_at)
  })

  it('lets a student who had already joined come back in', async () => {
    // Student B holds a session_participants row from the harness seed, which is
    // exactly the state a phone that dropped its connection is in.
    const seeded = await admin
      .from('session_participants')
      .select('student_id')
      .eq('session_id', fx.sessionBId)
      .eq('student_id', fx.studentBRosterId)
      .maybeSingle()
    expect(seeded.data, 'student B should already be a participant').not.toBeNull()

    const { data } = await fx.personas.studentB.client.rpc('join_session', {
      p_join_code: fx.joinCodeB,
    })
    expect(data.ok, JSON.stringify(data)).toBe(true)
  })

  it('turns away a student who had not joined', async () => {
    // Remove the participant row: same student, now indistinguishable from
    // someone arriving for the first time.
    await admin
      .from('session_participants')
      .delete()
      .eq('session_id', fx.sessionBId)
      .eq('student_id', fx.studentBRosterId)

    const { data } = await fx.personas.studentB.client.rpc('join_session', {
      p_join_code: fx.joinCodeB,
    })
    expect(data.ok).toBe(false)
    expect(data.error).toBe('ERR_ENTRY_LOCKED')
    // No queue to join: the instructor closed the room deliberately.
    expect(data.canRequestAccess).toBe(false)
  })

  it('still diagnoses the wrong section rather than hiding it behind the lock', async () => {
    // Student A is in section A; sessionB belongs to section B. A locked session
    // must not stop telling them what is actually wrong.
    const { data } = await fx.personas.studentA.client.rpc('join_session', {
      p_join_code: fx.joinCodeB,
    })
    expect(data.ok).toBe(false)
    expect(data.error).toBe('ERR_WRONG_SECTION')
  })

  it('lets them in again once entry is reopened', async () => {
    const unlocked = await fx.personas.owner.client.rpc('set_session_entry_lock', {
      p_session_id: fx.sessionBId,
      p_locked: false,
    })
    expect(unlocked.data.ok).toBe(true)

    const { data } = await fx.personas.studentB.client.rpc('join_session', {
      p_join_code: fx.joinCodeB,
    })
    expect(data.ok, JSON.stringify(data)).toBe(true)
  })

  it('shows students the lock without showing them who set it or when', async () => {
    await fx.personas.owner.client.rpc('set_session_entry_lock', {
      p_session_id: fx.sessionBId,
      p_locked: true,
    })

    const { data } = await fx.personas.studentB.client
      .from('v_session_public')
      .select('*')
      .eq('id', fx.sessionBId)
      .single()

    expect(data!.entry_locked).toBe(true)
    expect(Object.keys(data!)).not.toContain('entry_locked_at')
    expect(Object.keys(data!)).not.toContain('entry_locked_by')
  })
})

/**
 * Deleting a section's session must give the section back.
 *
 * Reported from real use: delete a quiz's sessions and the panel still shows
 * every section as opened, with no way to start. Two causes, and the one that
 * mattered is here — deletion is soft (§9.4, auditable and reversible), but
 * uniqueness counted deleted rows, so a deleted session consumed its section's
 * only slot for good.
 */
describe('a deleted session releases its section', () => {
  let quizId = ''
  let sectionId = ''

  beforeAll(async () => {
    const session = await admin
      .from('sessions')
      .select('quiz_id, section_id')
      .eq('id', fx.sessionAId)
      .single()
    quizId = session.data!.quiz_id as string
    sectionId = session.data!.section_id as string
  })

  it('refuses a second LIVE session for the same section', async () => {
    const clash = await admin.from('sessions').insert({
      quiz_id: quizId,
      section_id: sectionId,
      join_code: 'CLASH1'.replace('1', 'A'),
      state: 'LOBBY',
    })
    expect(clash.error?.code, 'two live sessions for one section must be refused').toBe('23505')
  })

  it('allows a new session once the old one is soft-deleted', async () => {
    await admin
      .from('sessions')
      .update({ deleted_at: new Date().toISOString(), delete_reason: 'test' })
      .eq('id', fx.sessionAId)

    const reopened = await admin
      .from('sessions')
      .insert({
        quiz_id: quizId,
        section_id: sectionId,
        join_code: 'REDRAW',
        state: 'LOBBY',
      })
      .select('id')
      .single()
    expect(reopened.error, reopened.error?.message).toBeNull()

    // And restoring the deleted one is now refused, which is the right way
    // round: the invariant is one LIVE session, not one row.
    const restore = await admin
      .from('sessions')
      .update({ deleted_at: null })
      .eq('id', fx.sessionAId)
    expect(restore.error?.code).toBe('23505')

    // Put the fixture back for anything that runs after this.
    await admin.from('sessions').delete().eq('id', reopened.data!.id)
    const restored = await admin
      .from('sessions')
      .update({ deleted_at: null, delete_reason: null })
      .eq('id', fx.sessionAId)
    expect(restored.error).toBeNull()
  })
})

