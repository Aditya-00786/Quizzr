/**
 * Soft deletion of sessions, quizzes and courses (PRD §10).
 *
 * Owner only. Soft delete with deleted_at / deleted_by / delete_reason and a
 * 30-day recovery window before hard deletion — nothing here removes a row.
 *
 * The reason this is a function rather than an UPDATE from the client:
 * "Deleting a quiz or session retroactively changes standings. The confirmation
 * dialog shows how many students' standing would shift and how many cross the
 * cutoff, before committing." That preview must be computed by the same code
 * that will do the recompute, and the delete and the recompute must happen
 * together — a quiz deleted without a recompute leaves every standing wrong
 * until someone notices.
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
import {
  computeCourseStandings,
  loadStandingsInputs,
  writeStandings,
} from '../_shared/standings.ts'

interface Payload {
  action: 'preview' | 'delete' | 'restore' | 'export_archive' | 'purge'
  target: 'session' | 'quiz' | 'course'
  id: string
  reason?: string
  /** Course deletion requires the course code typed back (§10). */
  typedConfirmation?: string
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
  if (!payload.id || !payload.target) return fail('ERR_MISSING', 'target and id are required')

  const courseId = await resolveCourse(caller, payload)
  if (!courseId) return fail('ERR_NOT_FOUND', 'No such entity', 404)

  // §3.1 — deleting sessions, quizzes or courses is owner-only.
  const denied = await requireCapability(caller, courseId, 'delete_entities')
  if (denied) return denied

  switch (payload.action) {
    case 'preview':
      return await previewImpact(caller, courseId, payload)
    case 'delete':
      return await softDelete(caller, courseId, payload)
    case 'restore':
      return await restore(caller, courseId, payload)
    case 'export_archive':
      return await exportArchive(caller, courseId)
    case 'purge':
      return await purge(caller, courseId, payload)
    default:
      return fail('ERR_BAD_ACTION', `Unknown action: ${String(payload.action)}`)
  }
})

async function resolveCourse(caller: Caller, payload: Payload): Promise<string | null> {
  if (payload.target === 'course') return payload.id

  if (payload.target === 'quiz') {
    const { data } = await caller.asService
      .from('quizzes')
      .select('course_id')
      .eq('id', payload.id)
      .maybeSingle()
    return (data?.course_id as string | undefined) ?? null
  }

  const { data } = await caller.asService
    .from('sessions')
    .select('quizzes(course_id)')
    .eq('id', payload.id)
    .maybeSingle()
  const quiz = data?.quizzes as unknown as { course_id: string } | null
  return quiz?.course_id ?? null
}

function exclusionFor(payload: Payload): { quizIds?: string[]; sessionIds?: string[] } {
  if (payload.target === 'quiz') return { quizIds: [payload.id] }
  if (payload.target === 'session') return { sessionIds: [payload.id] }
  return {}
}

/** Test 46: the numbers shown before committing. */
async function previewImpact(
  caller: Caller,
  courseId: string,
  payload: Payload,
): Promise<Response> {
  try {
    const inputs = await loadStandingsInputs(caller.asService, courseId, exclusionFor(payload))
    const after = computeCourseStandings(inputs, 'staff')

    const stored = await caller.asService
      .from('course_standings')
      .select('student_id, standing')
      .eq('course_id', courseId)

    const before = new Map(
      (stored.data ?? []).map((r) => [r.student_id as string, r.standing as number]),
    )

    const cutoff = inputs.cutoffTopN
    let shifted = 0
    let crossed = 0

    for (const row of after.rows) {
      const previous = before.get(row.studentId)
      if (previous === undefined || previous === row.standing) continue
      shifted += 1
      if (cutoff !== null && (previous <= cutoff) !== (row.standing <= cutoff)) crossed += 1
    }

    // Deleting one section's session leaves the quiz incomplete; §10 says the
    // dialog should offer to exclude the whole quiz instead, which is usually
    // what is wanted. Surfaced as a fact so the UI can offer it.
    let leavesQuizIncomplete = false
    if (payload.target === 'session') {
      const session = await caller.asService
        .from('sessions')
        .select('quiz_id')
        .eq('id', payload.id)
        .maybeSingle()
      const quiz = after.eligibility.find((e) => e.quizId === session.data?.quiz_id)
      leavesQuizIncomplete = quiz?.reason === 'incomplete'
    }

    return json({
      ok: true,
      studentsShifted: shifted,
      studentsCrossingCutoff: crossed,
      cutoffTopN: cutoff,
      leavesQuizIncomplete,
      eligibleQuizzesAfter: after.eligibility.filter((e) => e.eligible).length,
    })
  } catch (e) {
    return fail('ERR_PREVIEW_FAILED', e instanceof Error ? e.message : String(e), 500)
  }
}

async function softDelete(caller: Caller, courseId: string, payload: Payload): Promise<Response> {
  if (!payload.reason?.trim()) {
    return fail('ERR_REASON_REQUIRED', 'A deletion needs a reason')
  }

  const table = payload.target === 'course' ? 'courses' : payload.target === 'quiz' ? 'quizzes' : 'sessions'

  // §10 — course deletion cascades and requires typed confirmation.
  if (payload.target === 'course') {
    const course = await caller.asService
      .from('courses')
      .select('course_code')
      .eq('id', payload.id)
      .maybeSingle()
    if (payload.typedConfirmation?.trim() !== course.data?.course_code) {
      return fail(
        'ERR_CONFIRMATION_MISMATCH',
        `Type the course code (${course.data?.course_code}) to confirm.`,
      )
    }
  }

  const now = new Date().toISOString()
  const deleted = await caller.asService
    .from(table)
    .update({ deleted_at: now, deleted_by: caller.userId, delete_reason: payload.reason.trim() })
    .eq('id', payload.id)
    .is('deleted_at', null)
  if (deleted.error) return fail('ERR_DELETE_FAILED', deleted.error.message, 500)

  // The recompute is part of the delete, not a follow-up. A quiz removed from
  // the slot set without a recompute leaves every standing silently wrong.
  let recomputed = 0
  if (payload.target !== 'course') {
    try {
      const inputs = await loadStandingsInputs(caller.asService, courseId)
      const computed = computeCourseStandings(inputs, 'staff')
      recomputed = await writeStandings(caller.asService, courseId, computed.rows)
    } catch (e) {
      return fail('ERR_RECOMPUTE_FAILED', e instanceof Error ? e.message : String(e), 500)
    }
  }

  await audit(caller, {
    action: `${payload.target}.delete`,
    courseId,
    ...(payload.target === 'quiz' ? { quizId: payload.id } : {}),
    ...(payload.target === 'session' ? { sessionId: payload.id } : {}),
    payload: { reason: payload.reason.trim(), recomputedStudents: recomputed },
  })

  return json({
    ok: true,
    deletedAt: now,
    recomputedStudents: recomputed,
    // §10 — 30-day recovery window before hard deletion.
    recoverableUntil: new Date(Date.parse(now) + 30 * 24 * 60 * 60 * 1000).toISOString(),
  })
}

async function restore(caller: Caller, courseId: string, payload: Payload): Promise<Response> {
  const table = payload.target === 'course' ? 'courses' : payload.target === 'quiz' ? 'quizzes' : 'sessions'

  const restored = await caller.asService
    .from(table)
    .update({ deleted_at: null, deleted_by: null, delete_reason: null })
    .eq('id', payload.id)
  if (restored.error) return fail('ERR_RESTORE_FAILED', restored.error.message, 500)

  let recomputed = 0
  if (payload.target !== 'course') {
    const inputs = await loadStandingsInputs(caller.asService, courseId)
    const computed = computeCourseStandings(inputs, 'staff')
    recomputed = await writeStandings(caller.asService, courseId, computed.rows)
  }

  await audit(caller, {
    action: `${payload.target}.restore`,
    courseId,
    payload: { recomputedStudents: recomputed },
  })

  return json({ ok: true, recomputedStudents: recomputed })
}

/**
 * §10 — the export half of the export-and-purge tool.
 *
 * "Indefinite retention of names, BITS IDs, emails, and marks is a decision the
 * institute may later revisit; building the tool now is cheap, needing it under
 * time pressure is not."
 *
 * Returns the whole course as JSON, IDs preserved, which is also the shape
 * Appendix A.3's migration runbook asks for — so this doubles as the export step
 * of a future port rather than being a one-purpose tool.
 */
/**
 * Reads rows matching any of `values`, in chunks.
 *
 * A course can hold 10 sections x 20 quizzes = 200 sessions, and 400 roster
 * rows. Either list in a single URL risks 414, so the query is split — the
 * archive is not latency-sensitive and correctness at scale matters more than
 * round trips.
 */
async function selectInChunks(
  caller: Caller,
  table: string,
  column: string,
  values: string[],
  size = 50,
): Promise<{ rows: unknown[]; error: string | null }> {
  const rows: unknown[] = []
  for (let i = 0; i < values.length; i += size) {
    const { data, error } = await caller.asService
      .from(table)
      .select('*')
      .in(column, values.slice(i, i + size))
    if (error) return { rows, error: error.message }
    rows.push(...(data ?? []))
  }
  return { rows, error: null }
}

async function exportArchive(caller: Caller, courseId: string): Promise<Response> {
  const tables = [
    'courses',
    'course_settings',
    'course_members',
    'sections',
    'roster',
    'roster_section_history',
    'access_requests',
    'question_banks',
    'bank_versions',
    'quizzes',
    'sessions',
    'session_questions',
    'session_participants',
    'answers',
    'course_standings',
    'standings_snapshots',
    'audit_log',
  ]

  const archive: Record<string, unknown[]> = {}

  // Resolved once: every id list the chunked reads below need.
  const rosterIds = ((await caller.asService.from('roster').select('id').eq('course_id', courseId)).data ?? []).map((r) => r.id as string)
  const bankIds = ((await caller.asService.from('question_banks').select('id').eq('course_id', courseId)).data ?? []).map((b) => b.id as string)
  const quizIds = ((await caller.asService.from('quizzes').select('id').eq('course_id', courseId)).data ?? []).map((q) => q.id as string)
  const sessionIds: string[] = []
  for (let i = 0; i < quizIds.length; i += 50) {
    const { data } = await caller.asService.from('sessions').select('id').in('quiz_id', quizIds.slice(i, i + 50))
    sessionIds.push(...((data ?? []).map((s) => s.id as string)))
  }

  const chunked: Record<string, { column: string; values: string[] }> = {
    roster_section_history: { column: 'roster_id', values: rosterIds },
    bank_versions: { column: 'bank_id', values: bankIds },
    sessions: { column: 'quiz_id', values: quizIds },
    session_questions: { column: 'session_id', values: sessionIds },
    session_participants: { column: 'session_id', values: sessionIds },
    answers: { column: 'session_id', values: sessionIds },
  }

  for (const table of tables) {
    const chunk = chunked[table]
    if (chunk) {
      const { rows, error } = await selectInChunks(caller, table, chunk.column, chunk.values)
      if (error) return fail('ERR_EXPORT_FAILED', `${table}: ${error}`, 500)
      archive[table] = rows
      continue
    }

    let query = caller.asService.from(table).select('*')

    // Each table reaches the course by a different path; spelling them out is
    // clearer than a generic join and makes an omission obvious in review.
    switch (table) {
      case 'courses':
        query = query.eq('id', courseId)
        break
      case 'course_settings':
      case 'course_members':
      case 'sections':
      case 'roster':
      case 'access_requests':
      case 'question_banks':
      case 'quizzes':
      case 'course_standings':
      case 'standings_snapshots':
      case 'audit_log':
        query = query.eq('course_id', courseId)
        break
    }

    const { data, error } = await query
    if (error) return fail('ERR_EXPORT_FAILED', `${table}: ${error.message}`, 500)
    archive[table] = data ?? []
  }

  await audit(caller, {
    action: 'course.export_archive',
    courseId,
    payload: Object.fromEntries(Object.entries(archive).map(([t, rows]) => [t, rows.length])),
  })

  return json({
    ok: true,
    exportedAt: new Date().toISOString(),
    counts: Object.fromEntries(Object.entries(archive).map(([t, rows]) => [t, rows.length])),
    archive,
  })
}

/**
 * §10 — the purge half. Deliberately a TWO-KEY operation:
 *
 *   1. the course must already be soft-deleted, which starts the 30-day window
 *   2. the course code must be typed back
 *
 * A single call that both deletes and purges would make an accidental click
 * unrecoverable, and this is the one operation in the system with no undo.
 */
async function purge(caller: Caller, courseId: string, payload: Payload): Promise<Response> {
  const course = await caller.asService
    .from('courses')
    .select('course_code, course_name, deleted_at')
    .eq('id', courseId)
    .maybeSingle()
  if (!course.data) return fail('ERR_NOT_FOUND', 'No such course', 404)

  if (course.data.deleted_at === null) {
    return fail(
      'ERR_NOT_DELETED',
      'Delete the course first. Purging is only for a course already in its recovery window.',
    )
  }

  if (payload.typedConfirmation?.trim() !== course.data.course_code) {
    return fail(
      'ERR_CONFIRMATION_MISMATCH',
      `Type the course code (${course.data.course_code}) to confirm.`,
    )
  }

  // Recorded BEFORE the delete, because afterwards there is no course_id to
  // attach it to and the audit row would be orphaned by the cascade.
  await audit(caller, {
    action: 'course.purge',
    payload: {
      courseId,
      courseCode: course.data.course_code,
      courseName: course.data.course_name,
      reason: payload.reason?.trim() ?? null,
    },
  })

  const { error } = await caller.asService.from('courses').delete().eq('id', courseId)
  if (error) return fail('ERR_PURGE_FAILED', error.message, 500)

  return json({ ok: true, purged: true, courseCode: course.data.course_code })
}
