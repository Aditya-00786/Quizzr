/**
 * What an error says on screen.
 *
 * Only a UserError's message was written for the reader. Everything else — which
 * call failed, the database's own wording, an internal ERR_ code — is
 * diagnostic: it goes to the console, and the reader gets a plain sentence.
 */

import { UserError } from '@data/client.ts'

const FALLBACK = 'Something went wrong. Try again.'

/**
 * Codes a reader can act on, worded for them. A code that is not here is a
 * fault rather than a reason, and gets the fallback.
 */
const KNOWN: Record<string, string> = {
  ERR_FORBIDDEN: 'Your role on this course does not allow that.',
  ERR_NOT_ENROLLED: 'You are not on this course roster.',
  ERR_ROLE_CONFLICT: 'A person cannot be both staff and a student on the same course.',
  ERR_VERSION_IMMUTABLE: 'This version is published and cannot be edited. Edit the current draft instead.',
  ERR_REASON_REQUIRED: 'Give a reason first.',
  ERR_NO_DRAFT: 'This bank has no unpublished draft to publish.',
  ERR_SECTION_ALREADY_OPEN: 'This section already has a live session for this quiz.',
  ERR_SESSION_STARTED: 'This section has already started the quiz.',
  ERR_NO_SESSION: 'That session no longer exists. Refresh the page.',
  ERR_NOT_FOUND: 'That no longer exists. Refresh the page.',
  // Postgres: row-level security refused the write, or a unique key clashed.
  '42501': 'Your role on this course does not allow that.',
  '23505': 'That already exists.',
}

function codeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' && code in KNOWN) return code
  const message = (error as { message?: unknown }).message
  return typeof message === 'string' ? /ERR_[A-Z_]+/.exec(message)?.[0] : undefined
}

/** For a thrown error. */
export function describeError(error: unknown, fallback = FALLBACK): string {
  // By name as well as class: a hot reload can leave two copies of the class.
  if (error instanceof UserError || (error instanceof Error && error.name === 'UserError')) {
    return error.message
  }
  console.error(error)
  const code = codeOf(error)
  return (code && KNOWN[code]) || fallback
}

/** For an Edge Function's `{ ok: false, error, message }` reply. */
export function describeFailure(
  result: { error?: string; message?: string },
  fallback = FALLBACK,
): string {
  const known = result.error ? KNOWN[result.error] : undefined
  if (!known) console.error(result)
  return known ?? fallback
}
