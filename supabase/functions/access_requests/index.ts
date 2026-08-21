/**
 * Access request triage and resolution (PRD §3.5.2).
 *
 * Why this is an Edge Function rather than client code: the suggested-match list
 * is built from OTHER students' roster rows, which no student may read and which
 * §3.7 keeps off the client entirely. Matching therefore runs here, and only the
 * three ranked suggestions for one request ever leave the server.
 *
 * Every action requires the approve_access capability, which owners and
 * co-instructors hold and TAs do not (§3.1, test 17). Approving is roster
 * mutation — it decides who is graded.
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
import { suggestMatches } from '../../../src/core/nameMatch.ts'
import { toPublicDisplayName } from '../../../src/core/roster.ts'
import { uuidv7 } from '../../../src/core/ids.ts'

type Action = 'list' | 'approve_bind' | 'approve_new' | 'decline' | 'block'

interface Payload {
  action: Action
  courseId: string
  requestId?: string
  /** approve_bind: the roster row to write the requester's email into. */
  rosterId?: string
  /** approve_new: the section the new roster entry belongs to. */
  sectionId?: string
  studentName?: string
  bitsId?: string
  declineReason?: string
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

  if (!payload.courseId) return fail('ERR_NO_COURSE', 'courseId is required')

  const denied = await requireCapability(caller, payload.courseId, 'approve_access')
  if (denied) return denied

  switch (payload.action) {
    case 'list':
      return await listPending(caller, payload.courseId)
    case 'approve_bind':
      return await approveBind(caller, payload)
    case 'approve_new':
      return await approveNew(caller, payload)
    case 'decline':
    case 'block':
      return await declineOrBlock(caller, payload)
    default:
      return fail('ERR_BAD_ACTION', `Unknown action: ${String(payload.action)}`)
  }
})

async function listPending(caller: Caller, courseId: string): Promise<Response> {
  const requests = await caller.asService
    .from('access_requests')
    .select('id, requester_email, requester_display_name, submitted_bits_id, note, created_at')
    .eq('course_id', courseId)
    .eq('status', 'pending')
    .order('created_at')

  if (requests.error) return fail('ERR_QUERY', requests.error.message, 500)

  // Candidates are roster rows NOT already resolved by a human. A row with
  // bound_at set is a confirmed identity — offering it would let one click
  // reassign a student who is already being graded. Rows from a CSV have
  // bound_at null and a possibly-wrong derived email, which is exactly the case
  // this queue exists to fix.
  const roster = await caller.asService
    .from('roster')
    // Constraint named for the same reason as in src/data/roster.ts: two FKs
    // from roster to sections make an unqualified embed ambiguous.
    .select('id, student_name, bits_id, email, section_id, bound_at, sections!roster_section_id_course_id_fkey(name)')
    .eq('course_id', courseId)
    .is('removed_at', null)
    .is('bound_at', null)

  if (roster.error) return fail('ERR_QUERY', roster.error.message, 500)

  const staff = await caller.asService
    .from('course_members')
    .select('email')
    .eq('course_id', courseId)

  const staffEmails = new Set((staff.data ?? []).map((m) => m.email as string))

  const candidates = (roster.data ?? []).map((row) => ({
    rosterId: row.id as string,
    studentName: row.student_name as string,
    bitsId: row.bits_id as string | null,
    sectionName: (row.sections as { name: string } | null)?.name ?? '',
    email: row.email as string,
  }))

  const items = (requests.data ?? []).map((r) => {
    return {
      requestId: r.id,
      requesterEmail: r.requester_email,
      requesterDisplayName: r.requester_display_name,
      submittedBitsId: r.submitted_bits_id,
      note: r.note,
      createdAt: r.created_at,
      // Scores only. A human confirms every binding (§3.4.2).
      suggestions: suggestMatches(
        r.requester_display_name as string | null,
        r.requester_email as string,
        r.submitted_bits_id as string | null,
        candidates,
      ),
      // Surfaced so the UI can warn before the database refuses (§3.2).
      requesterIsStaff: staffEmails.has(r.requester_email as string),
    }
  })

  return json({ ok: true, requests: items })
}

async function approveBind(caller: Caller, payload: Payload): Promise<Response> {
  if (!payload.requestId || !payload.rosterId) {
    return fail('ERR_MISSING', 'requestId and rosterId are required')
  }

  const request = await caller.asService
    .from('access_requests')
    .select('id, course_id, requester_email, status')
    .eq('id', payload.requestId)
    .single()
  if (request.error) return fail('ERR_NO_REQUEST', request.error.message, 404)
  if (request.data.status !== 'pending') {
    return fail('ERR_ALREADY_RESOLVED', `Request is already ${request.data.status}`)
  }

  const target = await caller.asService
    .from('roster')
    .select('id, course_id, email, student_name')
    .eq('id', payload.rosterId)
    .single()
  if (target.error) return fail('ERR_NO_ROSTER_ROW', target.error.message, 404)
  if (target.data.course_id !== payload.courseId) {
    return fail('ERR_WRONG_COURSE', 'That roster row belongs to another course')
  }

  // Approval writes roster.email. There is no parallel allow-list (§3.5.2) —
  // one identity mechanism means one place to audit and one place for RLS to
  // read. The database re-checks the staff conflict and the uniqueness of the
  // email within the course, so those guards are not duplicated here.
  const bound = await caller.asService
    .from('roster')
    .update({
      email: request.data.requester_email,
      bound_by: caller.userId,
      bound_at: new Date().toISOString(),
      added_via: 'access_request',
    })
    .eq('id', payload.rosterId)

  if (bound.error) {
    if (/ERR_ROLE_CONFLICT/.test(bound.error.message)) {
      return fail(
        'ERR_ROLE_CONFLICT',
        'That account holds a staff role on this course, so it cannot be graded here (§3.2).',
        409,
      )
    }
    if (/duplicate key|unique/i.test(bound.error.message)) {
      return fail(
        'ERR_EMAIL_ALREADY_BOUND',
        'That email is already bound to another roster row in this course.',
        409,
      )
    }
    return fail('ERR_BIND_FAILED', bound.error.message, 500)
  }

  await caller.asService
    .from('access_requests')
    .update({
      status: 'approved',
      resolved_by: caller.userId,
      resolved_at: new Date().toISOString(),
      bound_roster_id: payload.rosterId,
    })
    .eq('id', payload.requestId)

  await audit(caller, {
    action: 'access_request.approve_bind',
    courseId: payload.courseId,
    payload: {
      requestId: payload.requestId,
      rosterId: payload.rosterId,
      email: request.data.requester_email,
      previousEmail: target.data.email,
      studentName: target.data.student_name,
    },
  })

  return json({ ok: true, rosterId: payload.rosterId })
}

async function approveNew(caller: Caller, payload: Payload): Promise<Response> {
  if (!payload.requestId || !payload.sectionId) {
    return fail('ERR_MISSING', 'requestId and sectionId are required')
  }

  const request = await caller.asService
    .from('access_requests')
    .select('id, course_id, requester_email, requester_display_name, submitted_bits_id, status')
    .eq('id', payload.requestId)
    .single()
  if (request.error) return fail('ERR_NO_REQUEST', request.error.message, 404)
  if (request.data.status !== 'pending') {
    return fail('ERR_ALREADY_RESOLVED', `Request is already ${request.data.status}`)
  }

  const studentName =
    payload.studentName?.trim() ||
    (request.data.requester_display_name as string | null) ||
    (request.data.requester_email as string).split('@')[0]

  const rosterId = uuidv7()
  const created = await caller.asService.from('roster').insert({
    id: rosterId,
    course_id: payload.courseId,
    section_id: payload.sectionId,
    student_name: studentName,
    bits_id: payload.bitsId ?? request.data.submitted_bits_id,
    email: request.data.requester_email,
    display_name: toPublicDisplayName(studentName),
    added_via: 'access_request',
    bound_by: caller.userId,
    bound_at: new Date().toISOString(),
  })

  if (created.error) {
    if (/ERR_ROLE_CONFLICT/.test(created.error.message)) {
      return fail(
        'ERR_ROLE_CONFLICT',
        'That account holds a staff role on this course (§3.2).',
        409,
      )
    }
    if (/duplicate key|unique/i.test(created.error.message)) {
      return fail(
        'ERR_EMAIL_ALREADY_BOUND',
        'That email is already on the roster for this course.',
        409,
      )
    }
    return fail('ERR_INSERT_FAILED', created.error.message, 500)
  }

  await caller.asService
    .from('access_requests')
    .update({
      status: 'approved',
      resolved_by: caller.userId,
      resolved_at: new Date().toISOString(),
      bound_roster_id: rosterId,
    })
    .eq('id', payload.requestId)

  await audit(caller, {
    action: 'access_request.approve_new',
    courseId: payload.courseId,
    payload: { requestId: payload.requestId, rosterId, sectionId: payload.sectionId, studentName },
  })

  return json({ ok: true, rosterId })
}

async function declineOrBlock(caller: Caller, payload: Payload): Promise<Response> {
  if (!payload.requestId) return fail('ERR_MISSING', 'requestId is required')

  const status = payload.action === 'block' ? 'blocked' : 'declined'

  const updated = await caller.asService
    .from('access_requests')
    .update({
      status,
      resolved_by: caller.userId,
      resolved_at: new Date().toISOString(),
      decline_reason: payload.declineReason ?? null,
    })
    .eq('id', payload.requestId)
    .eq('course_id', payload.courseId)

  if (updated.error) return fail('ERR_UPDATE_FAILED', updated.error.message, 500)

  // Declined and blocked requests are retained for audit — they are the record
  // of who was refused and why (§10).
  await audit(caller, {
    action: `access_request.${status}`,
    courseId: payload.courseId,
    payload: { requestId: payload.requestId, reason: payload.declineReason ?? null },
  })

  return json({ ok: true, status })
}
