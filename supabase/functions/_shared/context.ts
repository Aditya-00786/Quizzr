/**
 * Shared Edge Function plumbing (PRD §2.2, §2.3).
 *
 * Functions are thin handlers over core/. Everything here is transport and
 * authorisation: nothing in this file makes a domain decision.
 *
 * Written against the Web Fetch API signature specifically so that a future port
 * to a Node route is a rename rather than a rewrite (Appendix A.1).
 */

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

export function fail(code: string, message: string, status = 400): Response {
  return json({ ok: false, error: code, message }, status)
}

export interface Caller {
  /** Acts as the signed-in user: RLS applies, capabilities are theirs. */
  asUser: SupabaseClient
  /** Bypasses RLS. Use only after a capability check has passed. */
  asService: SupabaseClient
  email: string
  userId: string
}

/**
 * Resolves the caller from their JWT.
 *
 * The service-role client is created only after the token has been verified, and
 * every handler must still call requireCapability() before using it. A function
 * that reaches for asService without a capability check has silently become an
 * authorisation bypass, since the service role ignores every policy in §3.7.
 */
export async function resolveCaller(request: Request): Promise<Caller | Response> {
  const authHeader = request.headers.get('Authorization')
  if (!authHeader) return fail('ERR_NO_AUTH', 'Missing Authorization header', 401)

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceKey) {
    return fail('ERR_MISCONFIGURED', 'Function is missing Supabase environment variables', 500)
  }

  const asUser = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data, error } = await asUser.auth.getUser()
  if (error || !data.user?.email) {
    return fail('ERR_INVALID_TOKEN', 'Could not resolve the caller', 401)
  }

  const asService = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  return {
    asUser,
    asService,
    email: data.user.email.toLowerCase(),
    userId: data.user.id,
  }
}

/**
 * Capability check, evaluated by the database against the caller's own JWT —
 * never from a role name passed in by the client.
 */
export async function requireCapability(
  caller: Caller,
  courseId: string,
  capability: string,
): Promise<Response | null> {
  const { data, error } = await caller.asUser.rpc('has_capability', {
    p_course_id: courseId,
    p_capability: capability,
  })
  if (error) return fail('ERR_CAPABILITY_CHECK', error.message, 500)
  if (data !== true) {
    return fail('ERR_FORBIDDEN', `Requires the ${capability} capability`, 403)
  }
  return null
}

export async function audit(
  caller: Caller,
  entry: {
    action: string
    courseId?: string
    quizId?: string
    sessionId?: string
    payload?: Record<string, unknown>
  },
): Promise<void> {
  await caller.asService.from('audit_log').insert({
    actor_id: caller.userId,
    actor_email: caller.email,
    action: entry.action,
    course_id: entry.courseId ?? null,
    quiz_id: entry.quizId ?? null,
    session_id: entry.sessionId ?? null,
    payload: entry.payload ?? {},
  })
}
