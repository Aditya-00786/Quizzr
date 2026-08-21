/**
 * Void and un-void a question (PRD §6.6).
 *
 * The ONLY correction mechanism in the system. It applies uniformly to everyone
 * who sat that quiz — no per-student adjustment and no excused status — which is
 * what keeps it free of favouritism claims.
 *
 * Three properties this function has to get right:
 *
 *   1. A void removes the question from correct counts, points, time AND THE
 *      DENOMINATOR, then cascades to session results (§6.6, test 32). The
 *      denominator is the part that is easy to miss and changes every mark.
 *   2. Cross-section propagation. All sections take the same bank version, so a
 *      bad question is bad in every room. The default is to apply everywhere;
 *      declining is allowed and RECORDED, because leaving it live in one section
 *      breaks the comparability combined standings depend on (§7.2, test 33).
 *   3. A TA's void takes effect immediately, notifies owners and co-instructors,
 *      and is reversible by them. Immediate-but-visible-and-reversible buys
 *      operational speed without an unaccountable mark change (§6.6, test 25).
 *
 * Recompute goes through _shared/sessionScoring, which is the same code the live
 * close uses — a second implementation would eventually disagree with the
 * original delivery.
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
import { buildRevealPayload, loadSessionQuestions, rankSession } from '../_shared/sessionScoring.ts'

interface Payload {
  sessionId: string
  questionId: string
  /** Required when voiding; ignored when un-voiding. */
  reason?: string
  /** false records a deliberate decision NOT to propagate (§6.6). */
  propagate?: boolean
  unvoid?: boolean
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
  if (!payload.sessionId || !payload.questionId) {
    return fail('ERR_MISSING', 'sessionId and questionId are required')
  }

  const origin = await caller.asService
    .from('sessions')
    .select('id, quiz_id, section_id, quizzes(course_id)')
    .eq('id', payload.sessionId)
    .maybeSingle()
  if (origin.error || !origin.data) return fail('ERR_NO_SESSION', 'No such session', 404)

  const courseId = (origin.data.quizzes as unknown as { course_id: string }).course_id
  const denied = await requireCapability(caller, courseId, 'void_questions')
  if (denied) return denied

  const unvoid = payload.unvoid === true
  if (!unvoid && !payload.reason?.trim()) {
    // §6.6 makes the reason required. A void without one is an unexplained mark
    // change, which is the thing this mechanism exists to avoid.
    return fail('ERR_REASON_REQUIRED', 'A void needs a reason')
  }

  // §6.6: a TA's void is "reversible by them", meaning by owners and
  // co-instructors. So voiding needs void_questions (which TAs hold) and
  // reversing needs manage_course (which they do not) — a mark change is never
  // undone without someone with roster authority seeing it.
  if (unvoid) {
    const cannotReverse = await requireCapability(caller, courseId, 'manage_course')
    if (cannotReverse) {
      return fail(
        'ERR_REVERSE_FORBIDDEN',
        'Un-voiding is for owners and co-instructors.',
        403,
      )
    }
  }

  const role = await callerRole(caller, courseId)

  // §6.6 — the default is to apply to every delivery of this quiz. Declining is
  // allowed and recorded.
  const propagate = payload.propagate !== false
  const targets = propagate
    ? await siblingSessions(caller, origin.data.quiz_id as string, payload.questionId)
    : [payload.sessionId]

  const applied: Array<{ sessionId: string; ranked: number }> = []
  const now = new Date().toISOString()

  for (const sessionId of targets) {
    const update = unvoid
      ? { voided_at: null, voided_by: null, void_reason: null }
      : { voided_at: now, voided_by: caller.userId, void_reason: payload.reason!.trim() }

    const written = await caller.asService
      .from('session_questions')
      .update(update)
      .eq('session_id', sessionId)
      .eq('question_id', payload.questionId)
    if (written.error) return fail('ERR_VOID_FAILED', written.error.message, 500)

    // Recompute this delivery with the same code the live close uses.
    let ranked = 0
    try {
      ranked = await rankSession(caller.asService, sessionId)
    } catch (e) {
      return fail('ERR_RECOMPUTE_FAILED', e instanceof Error ? e.message : String(e), 500)
    }
    applied.push({ sessionId, ranked })

    // If this question is the one currently on screen, refresh the reveal so
    // phones showing a verdict switch to "Question voided" (§6.6).
    const session = await caller.asService
      .from('sessions')
      .select('current_question_id, state')
      .eq('id', sessionId)
      .maybeSingle()

    if (
      session.data?.current_question_id === payload.questionId &&
      session.data?.state === 'SHOWING_STATS'
    ) {
      const questions = await loadSessionQuestions(caller.asService, sessionId)
      const question = questions.find((q) => q.question_id === payload.questionId)
      if (question) {
        const revealPayload = await buildRevealPayload(caller.asService, sessionId, question)
        await caller.asService
          .from('sessions')
          .update({ reveal_payload: revealPayload })
          .eq('id', sessionId)
      }
    }
  }

  // Every void, un-void and propagation decision is audit-logged with actor and
  // timestamp. Exports mark voided questions explicitly, and students see voids
  // in their own results — transparency is what actually prevents appeals.
  await audit(caller, {
    action: unvoid ? 'question.unvoid' : 'question.void',
    courseId,
    quizId: origin.data.quiz_id as string,
    sessionId: payload.sessionId,
    payload: {
      questionId: payload.questionId,
      reason: payload.reason?.trim() ?? null,
      propagated: propagate,
      propagationDeclined: !propagate,
      appliedTo: applied.map((a) => a.sessionId),
      actorRole: role,
    },
  })

  // §6.6 — a TA's void notifies owners and co-instructors. Immediate, but never
  // invisible.
  if (role === 'ta') {
    await caller.asService.from('staff_notifications').insert({
      course_id: courseId,
      kind: unvoid ? 'ta_unvoid' : 'ta_void',
      payload: {
        questionId: payload.questionId,
        sessionId: payload.sessionId,
        reason: payload.reason?.trim() ?? null,
        actorEmail: caller.email,
        propagatedTo: applied.length,
      },
    })
  }

  return json({
    ok: true,
    voided: !unvoid,
    propagated: propagate,
    appliedTo: applied,
    notifiedStaff: role === 'ta',
  })
})

async function callerRole(caller: Caller, courseId: string): Promise<string | null> {
  const { data } = await caller.asService
    .from('course_members')
    .select('role')
    .eq('course_id', courseId)
    .eq('email', caller.email)
    .maybeSingle()
  return (data?.role as string | undefined) ?? null
}

/**
 * Every delivery of the same quiz that contains this question.
 *
 * Scoped by quiz rather than by question id alone: the same bank version can be
 * bound by more than one quiz, and voiding in one quiz must not silently reach
 * into another quiz's results.
 */
async function siblingSessions(
  caller: Caller,
  quizId: string,
  questionId: string,
): Promise<string[]> {
  const { data } = await caller.asService
    .from('session_questions')
    .select('session_id, sessions!inner(quiz_id, deleted_at)')
    .eq('question_id', questionId)
    .eq('sessions.quiz_id', quizId)
    .is('sessions.deleted_at', null)

  return (data ?? []).map((r) => r.session_id as string)
}
