/**
 * The one place the Supabase SDK is imported (PRD §2.3, acceptance test 47).
 *
 * Appendix A.1 calls this "the single highest-leverage convention in this
 * document": confining the vendor SDK to one directory makes the blast radius of
 * a future port knowable from a directory listing.
 */

import { createClient } from '@supabase/supabase-js'

const configuredUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

if (!configuredUrl || !anonKey) {
  throw new Error(
    'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.',
  )
}

/**
 * Reach the laptop's stack from a page opened somewhere else.
 *
 * `.env.local` points at http://127.0.0.1:54321, which is right on the laptop
 * and useless anywhere else — on a phone or a remote computer, 127.0.0.1 is that
 * device. So when the page was served from any other address (the Wi-Fi IP, an
 * ngrok tunnel), talk to the page's own origin instead: the dev and preview
 * servers forward Supabase's paths to the stack (vite.config.ts). One .env.local
 * then works on the laptop, a phone and through a tunnel, and it survives the
 * laptop getting a new IP on a different network.
 *
 * Narrow on purpose: only when the configured host is loopback. A hosted
 * project URL is never rewritten, so this cannot redirect production traffic to
 * whatever host served the page.
 */
function resolveUrl(configured: string): string {
  if (typeof window === 'undefined') return configured
  try {
    const target = new URL(configured)
    const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1']
    if (loopback.includes(target.hostname) && !loopback.includes(window.location.hostname)) {
      return window.location.origin
    }
  } catch {
    // Unparseable — leave it alone and let createClient report it.
  }
  return configured
}

const url = resolveUrl(configuredUrl)

if (import.meta.env.DEV && typeof window !== 'undefined') {
  // "Why can't my phone connect?" is answered by knowing which host the client
  // actually resolved, and the phone's own console is where you need to read it.
  ;(window as unknown as Record<string, unknown>).__quizzrSupabaseUrl = url
}

export const ALLOWED_EMAIL_DOMAIN =
  (import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN as string | undefined) ?? 'goa.bits-pilani.ac.in'

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    // PKCE rather than the implicit default. The implicit flow returns with the
    // tokens in the URL (#access_token=…) and clears them by assigning
    // location.hash, which PUSHES a history entry: Back right after signing in
    // then did nothing visible except put the access token in the address bar,
    // and a second Back reached Google. PKCE returns with a one-time ?code= and
    // removes it with history.replaceState, so the callback leaves one entry
    // and no token is ever in the URL.
    flowType: 'pkce',
  },
  realtime: {
    // Students subscribe to exactly one row (§12); nothing here needs a high
    // event rate, and a lower cap is one less way to melt campus Wi-Fi.
    params: { eventsPerSecond: 5 },
  },
})

/**
 * An error whose message was written for the person using the app, so the UI
 * shows it as is. Every other thrown error carries a diagnostic message (the
 * call that failed, the database's own wording) that belongs in the console,
 * not on screen.
 */
export class UserError extends Error {
  readonly code: string | undefined

  constructor(message: string, code?: string) {
    super(message)
    this.name = 'UserError'
    this.code = code
  }
}

/** Narrow a PostgREST error into something the UI can branch on. */
export interface DataError {
  code: string
  message: string
}

export function toDataError(error: { message: string; code?: string } | null): DataError | null {
  if (!error) return null
  // Server-side error codes travel inside the message (raise exception 'ERR_…'),
  // so surface the first ERR_ token when there is one.
  const tagged = /ERR_[A-Z_]+/.exec(error.message)
  return { code: tagged?.[0] ?? error.code ?? 'ERR_UNKNOWN', message: error.message }
}

/**
 * Unwraps a PostgREST result, throwing on error or a null payload.
 *
 * NonNullable in the return type is what makes call sites readable: PostgREST
 * types `data` as `T | null`, and without stripping the null here every caller
 * would need its own non-null assertion on every field.
 */
export function assertOk<T>(
  result: { data: T; error: { message: string; code?: string } | null },
  context: string,
): NonNullable<T> {
  if (result.error) {
    const e = toDataError(result.error)!
    throw Object.assign(new Error(`${context}: ${e.message}`), { code: e.code })
  }
  if (result.data === null || result.data === undefined) {
    throw Object.assign(new Error(`${context}: no data returned`), { code: 'ERR_NO_DATA' })
  }
  return result.data as NonNullable<T>
}

/**
 * Calls an Edge Function, and treats a dead session as a dead session.
 *
 * Every function verifies the caller's JWT before doing anything. If that
 * verification fails the token is not going to start working, so continuing to
 * click is pointless — but the state it leaves behind is genuinely misleading:
 * READS keep succeeding, because has_capability() matches on email as well as
 * auth.uid(), so a stale token still passes RLS while every function call
 * returns 401. The app looks signed in and healthy, and nothing works.
 *
 * That is not hypothetical. Resetting the local database recreates the auth
 * users, so any tab open at the time holds a token for a user id that no longer
 * exists — and the symptom is "the button does nothing", which reads as a bug in
 * whatever you happened to be clicking.
 *
 * So a token the server cannot resolve signs the user out, which puts them in
 * front of the one thing that fixes it.
 */
export async function invokeFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body })

  if (error) {
    const dead = await isUnauthenticated()
    if (dead) {
      await supabase.auth.signOut({ scope: 'local' })
      throw new UserError('Your session has expired. Sign in again.', 'ERR_SESSION_EXPIRED')
    }
    throw new Error(`${name}: ${error.message}`)
  }

  return data as T
}

/**
 * Distinguishes "the token is dead" from any other function failure.
 *
 * functions.invoke() collapses a non-2xx into a generic FunctionsHttpError
 * without the body, so the error code the function actually returned is not
 * available here. Asking the auth server directly is unambiguous and costs one
 * request on a path that has already failed.
 */
async function isUnauthenticated(): Promise<boolean> {
  const { data, error } = await supabase.auth.getUser()
  return Boolean(error) || data.user === null
}
