/**
 * Access requests (PRD §3.5).
 *
 * Staff actions go through the access_requests Edge Function, because the
 * suggested-match list is built from other students' roster rows and must never
 * reach a browser (§3.7). Student actions are plain RPCs — a student only ever
 * reads their own row.
 */

import { supabase, UserError } from './client.ts'
import type { MatchSuggestion } from '../core/nameMatch.ts'

export interface PendingRequest {
  requestId: string
  requesterEmail: string
  requesterDisplayName: string | null
  submittedBitsId: string | null
  note: string | null
  createdAt: string
  suggestions: MatchSuggestion[]
  requesterIsStaff: boolean
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('access_requests', { body })
  if (error) {
    // Edge Function errors carry the useful detail in the response body, not in
    // the transport error, so read it before giving up.
    let parsed: { error?: string; message?: string } = {}
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try {
        parsed = (await context.json()) as typeof parsed
      } catch {
        /* fall through to the transport error */
      }
    }
    const explained = explainFunctionError(parsed.error)
    if (explained) throw new UserError(explained, parsed.error)
    throw Object.assign(
      new Error(`access_requests: ${parsed.message ?? parsed.error ?? error.message}`),
      { code: parsed.error ?? 'ERR_FUNCTION' },
    )
  }
  return data as T
}

/** The failures a staff member can act on. Anything else is a fault, not a reason. */
function explainFunctionError(code?: string): string | null {
  switch (code) {
    case 'ERR_ALREADY_RESOLVED':
      return 'This request has already been dealt with.'
    case 'ERR_ROLE_CONFLICT':
      return 'That account holds a staff role on this course, so it cannot also be a student here.'
    case 'ERR_EMAIL_ALREADY_BOUND':
      return 'That email is already on the roster for this course.'
    case 'ERR_WRONG_COURSE':
      return 'That roster entry belongs to another course.'
    case 'ERR_FORBIDDEN':
      return 'Your role on this course does not allow that.'
    default:
      return null
  }
}

export async function listPendingRequests(courseId: string): Promise<PendingRequest[]> {
  const result = await invoke<{ ok: boolean; requests: PendingRequest[] }>({
    action: 'list',
    courseId,
  })
  return result.requests
}

/** Bind the requester's email into an existing roster row — one click (§3.5.2). */
export async function approveByBinding(input: {
  courseId: string
  requestId: string
  rosterId: string
}): Promise<void> {
  await invoke({ action: 'approve_bind', ...input })
}

/** Add a genuinely missing student; requires choosing a section (§3.5.2). */
export async function approveAsNewEntry(input: {
  courseId: string
  requestId: string
  sectionId: string
  studentName?: string
  bitsId?: string
}): Promise<void> {
  await invoke({ action: 'approve_new', ...input })
}

export async function declineRequest(input: {
  courseId: string
  requestId: string
  declineReason?: string
  block?: boolean
}): Promise<void> {
  await invoke({
    action: input.block ? 'block' : 'decline',
    courseId: input.courseId,
    requestId: input.requestId,
    declineReason: input.declineReason,
  })
}

// ---------------------------------------------------------------------------
// Student side (§3.5.1)
// ---------------------------------------------------------------------------

export interface MyRequestStatus {
  exists: boolean
  requestId?: string
  status?: 'pending' | 'approved' | 'declined' | 'blocked'
  createdAt?: string
  declineReason?: string | null
  /** True once a roster row exists for them — the signal to re-bootstrap. */
  admitted?: boolean
}

/**
 * Nothing is queued until the student presses the button — an access request is
 * a deliberate act, not a side effect of a failed sign-in (§3.5.1).
 */
export async function requestAccess(input: {
  joinCode: string
  bitsId?: string | undefined
  note?: string | undefined
}): Promise<{ ok: boolean; error?: string; status?: string; alreadyOpen?: boolean }> {
  const { data, error } = await supabase.rpc('request_access', {
    p_join_code: input.joinCode,
    p_bits_id: input.bitsId ?? null,
    p_note: input.note ?? null,
  })
  if (error) throw new Error(`requestAccess: ${error.message}`)
  return data
}

export async function myRequestStatus(courseId: string): Promise<MyRequestStatus> {
  const { data, error } = await supabase.rpc('my_access_request', { p_course_id: courseId })
  if (error) throw new Error(`myRequestStatus: ${error.message}`)
  return data as MyRequestStatus
}

/**
 * Watch the student's own request for a decision.
 *
 * Realtime replication is enabled on access_requests precisely for this (§12),
 * and RLS limits the student to their own row. The poll is a fallback for a
 * flaky connection, not the primary path — §13 wants approval to reach the
 * student within 3s with no manual refresh.
 */
export function watchMyRequest(
  courseId: string,
  email: string,
  onChange: (status: MyRequestStatus) => void,
): () => void {
  const channel = supabase
    .channel(`my-access-request:${courseId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'access_requests',
        filter: `requester_email=eq.${email}`,
      },
      () => {
        void myRequestStatus(courseId).then(onChange)
      },
    )
    .subscribe()

  const poll = window.setInterval(() => {
    void myRequestStatus(courseId).then(onChange)
  }, 5000)

  return () => {
    window.clearInterval(poll)
    void supabase.removeChannel(channel)
  }
}
