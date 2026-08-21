/**
 * The one place the Supabase SDK is imported (PRD §2.3, acceptance test 47).
 *
 * Appendix A.1 calls this "the single highest-leverage convention in this
 * document": confining the vendor SDK to one directory makes the blast radius of
 * a future port knowable from a directory listing.
 */

import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

if (!url || !anonKey) {
  throw new Error(
    'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.',
  )
}

export const ALLOWED_EMAIL_DOMAIN =
  (import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN as string | undefined) ?? 'goa.bits-pilani.ac.in'

export const supabase = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
  realtime: {
    // Students subscribe to exactly one row (§12); nothing here needs a high
    // event rate, and a lower cap is one less way to melt campus Wi-Fi.
    params: { eventsPerSecond: 5 },
  },
})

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
