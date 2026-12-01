/**
 * Reinstate a student the focus rules suspended — during the quiz or after it.
 *
 * A suspended student's quiz does not count: rankSession leaves them out, so
 * the boards skip them and the standings see the quiz as missed. Reinstating
 * reverses that with every answer they gave before the suspension, which
 * needs the session ranked again. During the quiz the next close would do it;
 * after the end nothing would, so it is done here, every time, with the same
 * code every close uses.
 *
 * The suspension itself is lifted by the reinstate_student SQL function,
 * called as the caller: its capability check (run_sessions) and its audit
 * entry are theirs. The service role is used only after it has succeeded.
 */

import { CORS_HEADERS, fail, json, resolveCaller } from '../_shared/context.ts'
import { rankSession } from '../_shared/sessionScoring.ts'

interface Payload {
  sessionId: string
  studentId: string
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
  if (!payload.sessionId || !payload.studentId) {
    return fail('ERR_BAD_REQUEST', 'sessionId and studentId are required')
  }

  const lifted = await caller.asUser.rpc('reinstate_student', {
    p_session_id: payload.sessionId,
    p_student_id: payload.studentId,
  })
  if (lifted.error) return fail('ERR_REINSTATE_FAILED', lifted.error.message, 500)

  // Refusals are answers, not failures (ERR_FORBIDDEN, or ERR_NOT_SUSPENDED
  // when a colleague got there first), so the app can tell them apart.
  const result = lifted.data as { ok: boolean; reason?: string }
  if (!result.ok) return json({ ok: false, error: result.reason ?? 'ERR_REINSTATE_FAILED' })

  let ranked = 0
  try {
    ranked = await rankSession(caller.asService, payload.sessionId)
  } catch (e) {
    return fail('ERR_RECOMPUTE_FAILED', e instanceof Error ? e.message : String(e), 500)
  }

  return json({ ok: true, ranked })
})
