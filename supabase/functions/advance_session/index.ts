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
import {
  buildRevealPayload,
  rankSession,
  scoreOneQuestion,
  scoringParamsForQuiz,
  type SessionQuestionRow,
} from '../_shared/sessionScoring.ts'
import type { SessionQuestionSnapshot, TransitionAction } from '../../../src/core/types.ts'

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
  const questionRows = (questions.data ?? []) as SessionQuestionRow[]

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

  // A question closing — its deadline, the instructor, or everyone answered —
  // first turns each student's unsubmitted selection into their answer, so the
  // scoring and the reveal below count it. A student who chose and ran out of
  // time before pressing Submit, or whose phone slept, is not left unanswered.
  let autoSubmitted = 0
  if (patch.state === 'SHOWING_STATS' && row.current_question_id) {
    const promoted = await service.rpc('promote_answer_drafts', {
      p_session_id: payload.sessionId,
      p_question_id: row.current_question_id as string,
    })
    if (promoted.error) return fail('ERR_AUTO_SUBMIT_FAILED', promoted.error.message, 500)
    autoSubmitted = (promoted.data as number | null) ?? 0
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
      payload: {
        from: snapshot.state,
        to: patch.state,
        index: patch.currentIndex ?? null,
        ...(autoSubmitted > 0 ? { autoSubmitted } : {}),
      },
    })
  }

  return json({
    ok: true,
    state: patch.state,
    currentIndex: patch.currentIndex ?? snapshot.currentIndex,
    deadlineAt: patch.deadlineAt ?? null,
    nextQuestionStartAt: patch.nextQuestionStartAt ?? null,
    autoSubmitted,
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

async function applyEffect(
  service: SupabaseClient,
  sessionId: string,
  sessionRow: Record<string, unknown>,
  questionRows: SessionQuestionRow[],
  effect: SideEffect,
): Promise<Record<string, unknown> | Response> {
  const question = (index: number) => questionRows.find((q) => q.order_index === index)

  try {
    switch (effect.kind) {
      case 'SCORE_QUESTION': {
        const q = question(effect.questionIndex)
        if (!q) return { scored: 0 }
        const params = await scoringParamsForQuiz(service, sessionRow.quiz_id as string)
        const scored = await scoreOneQuestion(
          service,
          sessionId,
          q,
          {
            questionStartedAt: sessionRow.question_started_at as string,
            // Only the pause time attributable to THIS question (§6.1).
            pausedMs: (sessionRow.paused_ms_current_question ?? 0) as number,
          },
          params,
        )
        return { scored }
      }

      case 'WRITE_REVEAL_PAYLOAD': {
        const q = question(effect.questionIndex)
        if (!q) return {}
        return { revealPayload: await buildRevealPayload(service, sessionId, q) }
      }

      case 'RANK_SESSION':
        return { ranked: await rankSession(service, sessionId) }

      case 'RECOMPUTE_STANDINGS':
        // Standings are Phase 4. Recording the intent keeps the trigger point
        // correct now, so wiring the recompute later is one call site.
        return { standingsRecomputeQueued: true }
    }
  } catch (e) {
    return fail('ERR_EFFECT_FAILED', e instanceof Error ? e.message : String(e), 500)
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
