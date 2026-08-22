/**
 * create_session — opens a quiz for one section, and deals that section's paper.
 *
 * This used to be a client-side write in data/quizzes.ts, which selected every
 * question in the bound version and inserted the snapshots from the browser.
 * Two reasons it had to move:
 *
 *   1. The draw must be unforgeable. "Randomly chosen from the pool" is a claim
 *      about fairness; a browser making the choice cannot support it, and an
 *      instructor accused of picking favourably would have no answer.
 *   2. §2.2 puts cold-path writes in Edge Functions over core/. The draw is
 *      core/questionDraw.ts, tested there, and this handler is transport.
 *
 * Redraw: passing an existing sessionId re-deals a session that has NOT started.
 * Settings stay editable until a section starts (quiz_settings_locked), so a
 * change to question_count has to be able to throw away the draws made under the
 * old value. A session that has started is refused — it has delivered questions
 * and answers hang off them.
 */

import {
  CORS_HEADERS,
  fail,
  json,
  requireCapability,
  resolveCaller,
  type Caller,
} from '../_shared/context.ts'
import { drawQuestionsForSection } from '../../../src/core/questionDraw.ts'
import { uuidv7 } from '../../../src/core/ids.ts'
import { generateJoinCode } from '../../../src/core/ids.ts'
import type { SessionQuestionSnapshot } from '../../../src/core/types.ts'

/**
 * The one points scale. Per-question and per-bank base points were removed once
 * the boards started reporting correct-of-delivered: points only order a
 * leaderboard, so the absolute number is unobservable and a setting for it would
 * be a knob with no effect. Kept at the old default so cum_points comparisons
 * across historical quizzes are undisturbed.
 */
const BASE_POINTS = 1000

interface Payload {
  quizId?: string
  sectionId?: string
  /** Redraw an existing, not-yet-started session instead of creating one. */
  sessionId?: string
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (request.method !== 'POST') return fail('ERR_METHOD', 'POST only', 405)

  const caller = await resolveCaller(request)
  if (caller instanceof Response) return caller

  let payload: Payload
  try {
    payload = await request.json()
  } catch {
    return fail('ERR_BAD_JSON', 'Body must be JSON')
  }

  if (payload.sessionId) return await redraw(caller, payload.sessionId)
  if (!payload.quizId || !payload.sectionId) {
    return fail('ERR_MISSING', 'quizId and sectionId are required')
  }
  return await create(caller, payload.quizId, payload.sectionId)
})

async function loadQuiz(caller: Caller, quizId: string) {
  return await caller.asService
    .from('quizzes')
    .select('id, course_id, bank_version_id, question_count, time_limit_ms')
    .eq('id', quizId)
    .is('deleted_at', null)
    .single()
}

/**
 * Questions already dealt to OTHER sections of this quiz, and how many sections
 * each has gone to. This is what makes the draw avoid overlap; deleted sessions
 * are excluded so a session created and removed does not permanently retire the
 * questions it happened to draw.
 */
async function usageByQuestion(
  caller: Caller,
  quizId: string,
  exceptSessionId: string | null,
): Promise<Map<string, number>> {
  const sessions = await caller.asService
    .from('sessions')
    .select('id')
    .eq('quiz_id', quizId)
    .is('deleted_at', null)
  if (sessions.error) throw new Error(`usage.sessions: ${sessions.error.message}`)

  const ids = (sessions.data ?? [])
    .map((s) => s.id as string)
    .filter((id) => id !== exceptSessionId)
  if (ids.length === 0) return new Map()

  const rows = await caller.asService
    .from('session_questions')
    .select('question_id')
    .in('session_id', ids)
  if (rows.error) throw new Error(`usage.questions: ${rows.error.message}`)

  const usage = new Map<string, number>()
  for (const row of rows.data ?? []) {
    const id = row.question_id as string
    usage.set(id, (usage.get(id) ?? 0) + 1)
  }
  return usage
}

/** The pool, with the option text each question needs for its snapshot. */
async function loadPool(caller: Caller, bankVersionId: string) {
  const questions = await caller.asService
    .from('questions')
    .select('id, order_index, text_md, question_options(id, order_index, text_md)')
    .eq('bank_version_id', bankVersionId)
    .order('order_index')
  if (questions.error) throw new Error(`pool: ${questions.error.message}`)
  return questions.data ?? []
}

function snapshotFor(
  question: { text_md: string; question_options: unknown },
  timeLimitMs: number,
): SessionQuestionSnapshot {
  const options = (question.question_options ?? []) as Array<Record<string, unknown>>
  return {
    textMd: question.text_md,
    timeLimitMs,
    basePoints: BASE_POINTS,
    options: options
      .map((o) => ({
        optionId: o.id as string,
        orderIndex: o.order_index as number,
        textMd: o.text_md as string,
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex),
  }
}

/** Writes the dealt paper. `orderIndex` is the DELIVERED order, already shuffled. */
async function writeQuestions(
  caller: Caller,
  sessionId: string,
  questionIds: readonly string[],
  pool: Array<{ id: string; text_md: string; question_options: unknown }>,
  timeLimitMs: number,
): Promise<string | null> {
  const byId = new Map(pool.map((q) => [q.id, q]))
  const rows = questionIds.map((questionId, i) => ({
    session_id: sessionId,
    question_id: questionId,
    order_index: i,
    snapshot: snapshotFor(byId.get(questionId)!, timeLimitMs),
  }))

  const written = await caller.asService.from('session_questions').insert(rows)
  return written.error ? written.error.message : null
}

async function manualPicks(
  caller: Caller,
  quizId: string,
  sectionId: string,
): Promise<string[] | undefined> {
  const rows = await caller.asService
    .from('quiz_section_questions')
    .select('question_id')
    .eq('quiz_id', quizId)
    .eq('section_id', sectionId)
  if (rows.error) throw new Error(`manual: ${rows.error.message}`)
  const ids = (rows.data ?? []).map((r) => r.question_id as string)
  return ids.length > 0 ? ids : undefined
}

async function reserveJoinCode(caller: Caller): Promise<string | null> {
  // Uniqueness is a database constraint; this retries rather than trusting one
  // draw from a 26-character alphabet.
  for (let i = 0; i < 8; i++) {
    const code = generateJoinCode()
    const { count } = await caller.asService
      .from('sessions')
      .select('id', { count: 'exact', head: true })
      .eq('join_code', code)
    if ((count ?? 0) === 0) return code
  }
  return null
}

async function create(caller: Caller, quizId: string, sectionId: string): Promise<Response> {
  const quiz = await loadQuiz(caller, quizId)
  if (quiz.error) return fail('ERR_NO_QUIZ', quiz.error.message, 404)

  const denied = await requireCapability(caller, quiz.data.course_id, 'run_sessions')
  if (denied) return denied

  const pool = await loadPool(caller, quiz.data.bank_version_id)
  const result = drawQuestionsForSection({
    pool: pool.map((q) => q.id as string),
    questionCount: quiz.data.question_count,
    usageByQuestion: await usageByQuestion(caller, quizId, null),
    manual: await manualPicks(caller, quizId, sectionId),
    random: Math.random,
  })
  if (!result.ok) return fail(result.error, 'Could not deal this section a paper')

  const joinCode = await reserveJoinCode(caller)
  if (!joinCode) return fail('ERR_NO_JOIN_CODE', 'Could not find an unused join code', 503)

  const sessionId = uuidv7()
  const session = await caller.asService
    .from('sessions')
    .insert({
      id: sessionId,
      quiz_id: quizId,
      section_id: sectionId,
      join_code: joinCode,
      state: 'LOBBY',
    })
    .select('id')
    .single()
  if (session.error) {
    // One live session per section (a partial unique index, so a deleted one
    // does not block). Worth naming rather than surfacing the raw constraint,
    // because the honest cause is usually two people opening the same section.
    if (session.error.code === '23505') {
      return fail('ERR_SECTION_ALREADY_OPEN', 'This section already has a live session')
    }
    return fail('ERR_CREATE_FAILED', session.error.message)
  }

  const wrote = await writeQuestions(
    caller,
    sessionId,
    result.questionIds,
    pool as never,
    quiz.data.time_limit_ms,
  )
  if (wrote) {
    // The session row without its questions would serve an empty quiz, so it
    // does not get to survive a failure here.
    await caller.asService.from('sessions').delete().eq('id', sessionId)
    return fail('ERR_CREATE_FAILED', wrote)
  }

  await caller.asService.from('audit_log').insert({
    actor_id: caller.userId,
    actor_email: caller.email,
    action: 'session.create',
    course_id: quiz.data.course_id,
    payload: {
      sessionId,
      sectionId,
      questionCount: result.questionIds.length,
      reusedCount: result.reusedCount,
      manual: result.manual,
    },
  })

  return json({
    ok: true,
    sessionId,
    joinCode,
    questionCount: result.questionIds.length,
    reusedCount: result.reusedCount,
    manual: result.manual,
  })
}

async function redraw(caller: Caller, sessionId: string): Promise<Response> {
  const session = await caller.asService
    .from('sessions')
    .select('id, quiz_id, section_id, started_at')
    .eq('id', sessionId)
    .is('deleted_at', null)
    .single()
  if (session.error) return fail('ERR_NO_SESSION', session.error.message, 404)

  const quiz = await loadQuiz(caller, session.data.quiz_id as string)
  if (quiz.error) return fail('ERR_NO_QUIZ', quiz.error.message, 404)

  const denied = await requireCapability(caller, quiz.data.course_id, 'run_sessions')
  if (denied) return denied

  if (session.data.started_at !== null) {
    // Answers hang off the delivered questions. Redealing here would orphan
    // them and change what a student was marked on.
    return fail('ERR_SESSION_STARTED', 'This section has already started the quiz')
  }

  const pool = await loadPool(caller, quiz.data.bank_version_id)
  const result = drawQuestionsForSection({
    pool: pool.map((q) => q.id as string),
    questionCount: quiz.data.question_count,
    // Its own current draw is excluded, or the redraw would be avoiding itself.
    usageByQuestion: await usageByQuestion(caller, session.data.quiz_id as string, sessionId),
    manual: await manualPicks(
      caller,
      session.data.quiz_id as string,
      session.data.section_id as string,
    ),
    random: Math.random,
  })
  if (!result.ok) return fail(result.error, 'Could not deal this section a paper')

  const cleared = await caller.asService
    .from('session_questions')
    .delete()
    .eq('session_id', sessionId)
  if (cleared.error) return fail('ERR_REDRAW_FAILED', cleared.error.message)

  const wrote = await writeQuestions(
    caller,
    sessionId,
    result.questionIds,
    pool as never,
    quiz.data.time_limit_ms,
  )
  if (wrote) return fail('ERR_REDRAW_FAILED', wrote)

  return json({
    ok: true,
    sessionId,
    questionCount: result.questionIds.length,
    reusedCount: result.reusedCount,
    manual: result.manual,
  })
}
