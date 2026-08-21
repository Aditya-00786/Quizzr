/**
 * advance_session — the only thing in the system that may write sessions.state
 * (PRD §2.2, §4.3).
 *
 * Cold path by design: twice per question, one trusted caller, latency-tolerant.
 * It holds transition legality, aggregates, correctness marking and scoring —
 * all of it delegated to core/, which the live path and every recompute share.
 *
 * Two callers, deliberately:
 *
 *   staff     a JWT with the run_sessions capability, from the control panel.
 *   watchdog  pg_cron over pg_net with a shared secret, restricted to
 *             FORCE_CLOSE. This is what makes auto-close a guarantee rather than
 *             a hope: if the instructor's tab dies mid-question, nothing else
 *             would ever close it (§4.3, test 45).
 *
 * Students never call this. They cannot: the capability check refuses them, and
 * they hold no write path to sessions at all.
 */

import {
  audit,
  fail,
  json,
  requireCapability,
  resolveCaller,
  CORS_HEADERS,
  type Caller,
} from '../_shared/context.ts'
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { advance, type SessionSnapshot, type SideEffect } from '../../../src/core/stateMachine.ts'
import { computeSessionResults, scoreQuestion } from '../../../src/core/scoring.ts'
import type {
  AnswerRecord,
  ParticipantInput,
  QuestionScoringContext,
  ScoredAnswer,
  SessionQuestionSnapshot,
  TransitionAction,
} from '../../../src/core/types.ts'

interface Payload {
  sessionId: string
  expectedFromState: string
  action: TransitionAction
  source?: 'staff' | 'watchdog'
  /** Length of TRANSITION_COUNTDOWN when the runner uses one. */
  transitionCountdownMs?: number
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (request.method !== 'POST') return fail('ERR_METHOD', 'POST only', 405)

  let payload: Payload
  try {
    payload = await request.json()
  } catch {
    return fail('ERR_BAD_JSON', 'Body must be JSON')
  }
  if (!payload.sessionId || !payload.action || !payload.expectedFromState) {
    return fail('ERR_MISSING', 'sessionId, expectedFromState and action are required')
  }

  const watchdogSecret = request.headers.get('x-watchdog-secret')
  const service = serviceClient()
  if (!service) return fail('ERR_MISCONFIGURED', 'Function is missing environment variables', 500)

  // ---- watchdog path: no user, one permitted action.
  if (watchdogSecret) {
    const expected = await configValue(service, 'watchdog_shared_secret')
    if (!expected || watchdogSecret !== expected) {
      return fail('ERR_BAD_SECRET', 'Watchdog secret does not match', 403)
    }
    if (payload.action !== 'FORCE_CLOSE' && payload.action !== 'DEADLINE_REACHED') {
      return fail('ERR_WATCHDOG_SCOPE', 'The watchdog may only close a question', 403)
    }
    return await run(service, payload, { actorId: null, actorEmail: 'watchdog' })
  }

  // ---- staff path
  const caller = await resolveCaller(request)
  if (caller instanceof Response) return caller

  const courseId = await courseOfSession(service, payload.sessionId)
  if (!courseId) return fail('ERR_NO_SESSION', 'No such session', 404)

  const denied = await requireCapability(caller, courseId, 'run_sessions')
  if (denied) return denied

  return await run(service, payload, {
    actorId: caller.userId,
    actorEmail: caller.email,
    caller,
    courseId,
  })
})

function serviceClient(): SupabaseClient | null {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function configValue(service: SupabaseClient, key: string): Promise<string | null> {
  const { data } = await service.from('app_config').select('value').eq('key', key).maybeSingle()
  return (data?.value as string | undefined) ?? null
}

async function courseOfSession(
  service: SupabaseClient,
  sessionId: string,
): Promise<string | null> {
  const { data } = await service
    .from('sessions')
    .select('quizzes(course_id)')
    .eq('id', sessionId)
    .maybeSingle()
  const quiz = data?.quizzes as unknown as { course_id: string } | null
  return quiz?.course_id ?? null
}

interface Actor {
  actorId: string | null
  actorEmail: string
  caller?: Caller
  courseId?: string
}

async function run(
  service: SupabaseClient,
  payload: Payload,
  actor: Actor,
): Promise<Response> {
  const session = await service
    .from('sessions')
    .select('*')
    .eq('id', payload.sessionId)
    .is('deleted_at', null)
    .maybeSingle()

  if (session.error) return fail('ERR_QUERY', session.error.message, 500)
  if (!session.data) return fail('ERR_NO_SESSION', 'No such session', 404)
  const row = session.data as Record<string, unknown>

  const questions = await service
    .from('session_questions')
    .select('question_id, order_index, snapshot, voided_at, started_at, closed_at')
    .eq('session_id', payload.sessionId)
    .order('order_index')

  if (questions.error) return fail('ERR_QUERY', questions.error.message, 500)
  const questionRows = questions.data ?? []

  const snapshot: SessionSnapshot = {
    state: row.state as SessionSnapshot['state'],
    pausedFromState: (row.paused_from_state ?? null) as SessionSnapshot['pausedFromState'],
    currentIndex: (row.current_index ?? null) as number | null,
    totalQuestions: questionRows.length,
    questionStartedAt: (row.question_started_at ?? null) as string | null,
    deadlineAt: (row.deadline_at ?? null) as string | null,
    pausedAt: (row.paused_at ?? null) as string | null,
    pausedMsTotal: (row.paused_ms_total ?? 0) as number,
    pausedMsCurrentQuestion: (row.paused_ms_current_question ?? 0) as number,
  }

  // Idempotency on (session, question_index, target_state) — §4.3. The watchdog
  // and the runner's dashboard both propose the close, and whichever loses the
  // race must not be reported as a failure.
  if (isAlreadyApplied(snapshot, payload.action)) {
    return json({ ok: true, state: snapshot.state, idempotent: true })
  }

  const now = new Date().toISOString()

  // The time limit of the question about to open comes from its frozen snapshot,
  // never from the live bank (§11).
  const openingIndex = nextIndexFor(snapshot, payload.action)
  const openingSnapshot =
    openingIndex === null
      ? undefined
      : (questionRows.find((q) => q.order_index === openingIndex)?.snapshot as
          | SessionQuestionSnapshot
          | undefined)

  const outcome = advance(snapshot, {
    action: payload.action,
    expectedFromState: payload.expectedFromState as SessionSnapshot['state'],
    now,
    ...(openingSnapshot ? { nextQuestionTimeLimitMs: openingSnapshot.timeLimitMs } : {}),
    ...(payload.transitionCountdownMs !== undefined
      ? { transitionCountdownMs: payload.transitionCountdownMs }
      : {}),
  })

  if (!outcome.ok) {
    // ERR_STALE_STATE is the double-click case and is expected traffic, not a
    // fault: 409 rather than 500.
    return json({ ok: false, error: outcome.error, state: snapshot.state }, 409)
  }

  const patch = outcome.patch
  const update: Record<string, unknown> = { state: patch.state }
  if ('pausedFromState' in patch) update.paused_from_state = patch.pausedFromState
  if ('currentIndex' in patch) update.current_index = patch.currentIndex
  if ('questionStartedAt' in patch) update.question_started_at = patch.questionStartedAt
  if ('deadlineAt' in patch) update.deadline_at = patch.deadlineAt
  if ('nextQuestionStartAt' in patch) update.next_question_start_at = patch.nextQuestionStartAt
  if ('pausedAt' in patch) update.paused_at = patch.pausedAt
  if ('pausedMsTotal' in patch) update.paused_ms_total = patch.pausedMsTotal
  if ('pausedMsCurrentQuestion' in patch) {
    update.paused_ms_current_question = patch.pausedMsCurrentQuestion
  }
  if ('startedAt' in patch) update.started_at = patch.startedAt
  if ('endedAt' in patch) update.ended_at = patch.endedAt
  update.last_activity_at = now

  // Opening a question sets the live pointer and clears any stale reveal, so a
  // phone cannot show the previous question's answer alongside the new one.
  if (patch.state === 'QUESTION_ACTIVE' && openingIndex !== null) {
    const opening = questionRows.find((q) => q.order_index === openingIndex)
    if (!opening) return fail('ERR_NO_QUESTION', `No question at index ${openingIndex}`, 500)
    update.current_question_id = opening.question_id
    update.reveal_payload = null
  }

  // Side effects run BEFORE the state write when they must be visible the moment
  // the state flips. A phone that sees SHOWING_STATS with no reveal_payload
  // would render an empty verdict.
  const effectResults: Record<string, unknown> = {}
  for (const effect of outcome.sideEffects) {
    const result = await applyEffect(service, payload.sessionId, row, questionRows, effect)
    if (result instanceof Response) return result
    Object.assign(effectResults, result)
  }
  if (effectResults.revealPayload) update.reveal_payload = effectResults.revealPayload

  const written = await service.from('sessions').update(update).eq('id', payload.sessionId)
  if (written.error) return fail('ERR_WRITE_FAILED', written.error.message, 500)

  // Mark the delivered question closed, for analytics and the void UI.
  if (patch.state === 'SHOWING_STATS' && snapshot.currentIndex !== null) {
    await service
      .from('session_questions')
      .update({ closed_at: now })
      .eq('session_id', payload.sessionId)
      .eq('question_id', row.current_question_id as string)
  }
  if (patch.state === 'QUESTION_ACTIVE' && openingIndex !== null) {
    await service
      .from('session_questions')
      .update({ started_at: now })
      .eq('session_id', payload.sessionId)
      .eq('order_index', openingIndex)
  }

  // A quiz is complete when every section's session has ENDED (§7.2).
  if (patch.state === 'ENDED') await markQuizCompleteIfDone(service, row.quiz_id as string)

  if (actor.caller && actor.courseId) {
    await audit(actor.caller, {
      action: `session.${payload.action.toLowerCase()}`,
      courseId: actor.courseId,
      sessionId: payload.sessionId,
      payload: { from: snapshot.state, to: patch.state, index: patch.currentIndex ?? null },
    })
  }

  return json({
    ok: true,
    state: patch.state,
    currentIndex: patch.currentIndex ?? snapshot.currentIndex,
    deadlineAt: patch.deadlineAt ?? null,
    nextQuestionStartAt: patch.nextQuestionStartAt ?? null,
    ...effectResults,
  })
}

function isAlreadyApplied(snapshot: SessionSnapshot, action: TransitionAction): boolean {
  const closing = action === 'FORCE_CLOSE' || action === 'DEADLINE_REACHED' || action === 'ALL_ANSWERED'
  return closing && snapshot.state === 'SHOWING_STATS'
}

function nextIndexFor(snapshot: SessionSnapshot, action: TransitionAction): number | null {
  if (action === 'START') return 0
  if (action === 'COUNTDOWN_ELAPSED') return (snapshot.currentIndex ?? -1) + 1
  if (action === 'NEXT' && snapshot.state === 'LEADERBOARD') return (snapshot.currentIndex ?? -1) + 1
  if (action === 'RESUME' && snapshot.pausedFromState === 'QUESTION_ACTIVE') {
    return snapshot.currentIndex
  }
  return null
}

// ---------------------------------------------------------------------------

type QuestionRow = {
  question_id: string
  order_index: number
  snapshot: SessionQuestionSnapshot
  voided_at: string | null
  /** NULL until the question is actually opened to the room. */
  started_at: string | null
}

async function applyEffect(
  service: SupabaseClient,
  sessionId: string,
  sessionRow: Record<string, unknown>,
  questionRows: Array<Record<string, unknown>>,
  effect: SideEffect,
): Promise<Record<string, unknown> | Response> {
  switch (effect.kind) {
    case 'SCORE_QUESTION':
      return await scoreOneQuestion(service, sessionId, sessionRow, questionRows, effect.questionIndex)
    case 'WRITE_REVEAL_PAYLOAD':
      return await buildRevealPayload(service, sessionId, questionRows, effect.questionIndex)
    case 'RANK_SESSION':
      return await rankSession(service, sessionId, questionRows)
    case 'RECOMPUTE_STANDINGS':
      // Standings are Phase 4. Recording the intent keeps the trigger point
      // correct now, so wiring the recompute later is one call site.
      return { standingsRecomputeQueued: true }
  }
}

/**
 * §6.1 — correctness and points are written HERE, on close, never at submit
 * time. This is what lets submit_answer answer a phone without leaking whether
 * it was right.
 */
async function scoreOneQuestion(
  service: SupabaseClient,
  sessionId: string,
  sessionRow: Record<string, unknown>,
  questionRows: Array<Record<string, unknown>>,
  questionIndex: number,
): Promise<Record<string, unknown> | Response> {
  const question = questionRows.find((q) => q.order_index === questionIndex) as
    | QuestionRow
    | undefined
  if (!question) return { scored: 0 }

  const params = await scoringParams(service, sessionRow.quiz_id as string)
  if (!params) return fail('ERR_NO_BANK', 'Could not read the bank scoring parameters', 500)

  const correct = await service
    .from('question_options')
    .select('id')
    .eq('question_id', question.question_id)
    .eq('is_correct', true)

  if (correct.error) return fail('ERR_QUERY', correct.error.message, 500)
  const correctOptionIds = (correct.data ?? []).map((o) => o.id as string)

  const answers = await service
    .from('answers')
    .select('id, student_id, option_id, server_received_at')
    .eq('session_id', sessionId)
    .eq('question_id', question.question_id)

  if (answers.error) return fail('ERR_QUERY', answers.error.message, 500)

  const context: QuestionScoringContext = {
    questionId: question.question_id,
    correctOptionIds,
    basePoints: question.snapshot.basePoints,
    timeLimitMs: question.snapshot.timeLimitMs,
    questionStartedAt: sessionRow.question_started_at as string,
    // Only the pause time attributable to THIS question (§6.1).
    pausedMs: (sessionRow.paused_ms_current_question ?? 0) as number,
    voided: question.voided_at !== null,
  }

  const records: AnswerRecord[] = (answers.data ?? []).map((a) => ({
    studentId: a.student_id as string,
    questionId: question.question_id,
    optionId: a.option_id as string,
    serverReceivedAt: a.server_received_at as string,
  }))

  const scored = scoreQuestion(records, context, params)
  const byStudent = new Map(scored.map((s) => [s.studentId, s]))
  const scoredAt = new Date().toISOString()

  for (const answer of answers.data ?? []) {
    const s = byStudent.get(answer.student_id as string)
    if (!s) continue
    const written = await service
      .from('answers')
      .update({
        elapsed_ms: s.elapsedMs,
        is_correct: s.isCorrect,
        points_awarded: s.pointsAwarded,
        scored_at: scoredAt,
      })
      .eq('id', answer.id as string)
    if (written.error) return fail('ERR_SCORE_WRITE', written.error.message, 500)
  }

  return { scored: scored.length }
}

/**
 * §5.5 — the only write that ever exposes correctness, and only after the
 * question closes. No individual student is ever named in it.
 */
async function buildRevealPayload(
  service: SupabaseClient,
  sessionId: string,
  questionRows: Array<Record<string, unknown>>,
  questionIndex: number,
): Promise<Record<string, unknown> | Response> {
  const question = questionRows.find((q) => q.order_index === questionIndex) as
    | QuestionRow
    | undefined
  if (!question) return {}

  const correct = await service
    .from('question_options')
    .select('id')
    .eq('question_id', question.question_id)
    .eq('is_correct', true)
  if (correct.error) return fail('ERR_QUERY', correct.error.message, 500)

  const answers = await service
    .from('answers')
    .select('option_id')
    .eq('session_id', sessionId)
    .eq('question_id', question.question_id)
  if (answers.error) return fail('ERR_QUERY', answers.error.message, 500)

  const distribution: Record<string, number> = {}
  for (const option of question.snapshot.options) distribution[option.optionId] = 0
  for (const a of answers.data ?? []) {
    const id = a.option_id as string
    distribution[id] = (distribution[id] ?? 0) + 1
  }

  const participants = await service
    .from('session_participants')
    .select('student_id', { count: 'exact', head: true })
    .eq('session_id', sessionId)

  return {
    revealPayload: {
      questionId: question.question_id,
      correctOptionIds: (correct.data ?? []).map((o) => o.id as string),
      distribution,
      answered: (answers.data ?? []).length,
      participants: participants.count ?? 0,
      voided: question.voided_at !== null,
    },
  }
}

/** §6.2 — per-session results and rank, over non-voided questions. */
async function rankSession(
  service: SupabaseClient,
  sessionId: string,
  questionRows: Array<Record<string, unknown>>,
): Promise<Record<string, unknown> | Response> {
  const participants = await service
    .from('session_participants')
    .select('student_id, display_name')
    .eq('session_id', sessionId)
  if (participants.error) return fail('ERR_QUERY', participants.error.message, 500)

  const answers = await service
    .from('answers')
    .select('student_id, question_id, option_id, elapsed_ms, is_correct, points_awarded')
    .eq('session_id', sessionId)
    .not('scored_at', 'is', null)
  if (answers.error) return fail('ERR_QUERY', answers.error.message, 500)

  const session = await service
    .from('sessions')
    .select('quizzes(course_id)')
    .eq('id', sessionId)
    .single()
  const course = session.data?.quizzes as unknown as { course_id: string }

  const settings = await service
    .from('course_settings')
    .select('per_quiz_marks_enabled, per_quiz_max_marks')
    .eq('course_id', course.course_id)
    .maybeSingle()

  const scored: ScoredAnswer[] = (answers.data ?? []).map((a) => ({
    studentId: a.student_id as string,
    questionId: a.question_id as string,
    optionId: a.option_id as string,
    elapsedMs: (a.elapsed_ms ?? 0) as number,
    isCorrect: (a.is_correct ?? false) as boolean,
    pointsAwarded: (a.points_awarded ?? 0) as number,
  }))

  // The denominator is the questions actually DELIVERED, not every question
  // loaded into the session.
  //
  // §6.3 says "non_voided_question_count" without saying delivered, but a
  // session ended early would otherwise mark students out of questions nobody
  // was asked: end after question 2 of 3 and everyone's best possible score
  // becomes 2/3. "You got 7 of 10 right" is only defensible when the 10 were
  // put to the room. A question that never opened has started_at NULL.
  const delivered = (questionRows as QuestionRow[]).filter((q) => q.started_at !== null)

  const contexts: QuestionScoringContext[] = delivered.map((q) => ({
    questionId: q.question_id,
    correctOptionIds: [],
    basePoints: q.snapshot.basePoints,
    timeLimitMs: q.snapshot.timeLimitMs,
    questionStartedAt: new Date(0).toISOString(),
    pausedMs: 0,
    // The only field aggregation actually reads: a voided question contributes
    // nothing to any track, and leaves the denominator too (§6.6).
    voided: q.voided_at !== null,
  }))

  const inputs: ParticipantInput[] = (participants.data ?? []).map((p) => ({
    studentId: p.student_id as string,
    displayName: p.display_name as string,
  }))

  const results = computeSessionResults({
    participants: inputs,
    scored,
    questions: contexts,
    marks: {
      perQuizMarksEnabled: (settings.data?.per_quiz_marks_enabled ?? true) as boolean,
      perQuizMaxMarks: (settings.data?.per_quiz_max_marks ?? null) as number | null,
    },
  })

  for (const r of results) {
    const written = await service
      .from('session_participants')
      .update({
        correct_count: r.correctCount,
        total_points: r.totalPoints,
        total_time_ms: r.totalTimeMs,
        session_rank: r.sessionRank,
        session_marks: r.sessionMarks,
      })
      .eq('session_id', sessionId)
      .eq('student_id', r.studentId)
    if (written.error) return fail('ERR_RANK_WRITE', written.error.message, 500)
  }

  return { ranked: results.length }
}

async function scoringParams(
  service: SupabaseClient,
  quizId: string,
): Promise<{ speedWeight: number; latencyGraceMs: number } | null> {
  const { data } = await service
    .from('quizzes')
    .select('bank_versions(question_banks(speed_weight, latency_grace_ms))')
    .eq('id', quizId)
    .maybeSingle()

  const version = data?.bank_versions as unknown as
    | { question_banks: { speed_weight: number; latency_grace_ms: number } }
    | undefined
  if (!version?.question_banks) return null

  return {
    speedWeight: Number(version.question_banks.speed_weight),
    latencyGraceMs: version.question_banks.latency_grace_ms,
  }
}

async function markQuizCompleteIfDone(service: SupabaseClient, quizId: string): Promise<void> {
  const sections = await service
    .from('sessions')
    .select('state, section_id')
    .eq('quiz_id', quizId)
    .is('deleted_at', null)

  const rows = sections.data ?? []
  const allDone = rows.length > 0 && rows.every((s) => s.state === 'ENDED' || s.state === 'ABANDONED')

  await service
    .from('quizzes')
    .update({ state: allDone ? 'complete' : 'in_progress' })
    .eq('id', quizId)
}
