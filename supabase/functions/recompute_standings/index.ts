/**
 * recompute_standings (PRD §2.2, §6.4, §7.4, §10).
 *
 * Runs after a session ends, a void, a delete, or a settings change. Shares the
 * exact scoring and slot code with the live path — §2.2's whole point.
 *
 * Four actions, deliberately one function:
 *
 *   recompute  materialise course_standings from current data
 *   preview    compute WITHOUT writing, optionally excluding quizzes or
 *              sessions, and report how many students' standing shifts and how
 *              many cross the cutoff (§10, test 46)
 *   publish    write an immutable snapshot students then see (§7.4)
 *   read       the staff view, including per-student dropped-quiz detail
 *
 * `preview` and `recompute` go through the same loader with the same exclusion
 * set, so a deletion preview cannot disagree with what deletion actually does.
 * A preview that lies is worse than no preview.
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
  type Exclusion,
} from '../_shared/standings.ts'
import { flagNearCutoff } from '../../../src/core/standings.ts'
import type { StandingRow } from '../../../src/core/types.ts'

interface Payload {
  action?: 'recompute' | 'preview' | 'publish' | 'read'
  courseId: string
  exclude?: Exclusion
  audience?: 'staff' | 'student'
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
  if (!payload.courseId) return fail('ERR_MISSING', 'courseId is required')

  const action = payload.action ?? 'read'

  // Publishing is a roster-grade act — it fixes what students see — so it needs
  // publish_standings, which TAs do not hold (§3.1, test 22).
  const capability = action === 'publish' ? 'publish_standings' : 'view_analytics'
  const denied = await requireCapability(caller, payload.courseId, capability)
  if (denied) return denied

  switch (action) {
    case 'recompute':
      return await recompute(caller, payload)
    case 'preview':
      return await preview(caller, payload)
    case 'publish':
      return await publish(caller, payload)
    case 'read':
      return await read(caller, payload)
    default:
      return fail('ERR_BAD_ACTION', `Unknown action: ${String(action)}`)
  }
})

async function recompute(caller: Caller, payload: Payload): Promise<Response> {
  try {
    const inputs = await loadStandingsInputs(caller.asService, payload.courseId)
    const computed = computeCourseStandings(inputs, 'staff')
    const written = await writeStandings(caller.asService, payload.courseId, computed.rows)

    return json({
      ok: true,
      students: written,
      eligibleQuizzes: computed.eligibility.filter((e) => e.eligible).length,
      excludedQuizzes: computed.eligibility.filter((e) => !e.eligible),
      dropWarning: computed.dropWarning,
    })
  } catch (e) {
    return fail('ERR_RECOMPUTE_FAILED', e instanceof Error ? e.message : String(e), 500)
  }
}

/**
 * §10 — "The confirmation dialog shows how many students' standing would shift
 * and how many cross the cutoff, before committing."
 *
 * Both numbers are computed by diffing a hypothetical against the stored
 * standing, so the preview is arithmetic rather than an estimate.
 */
async function preview(caller: Caller, payload: Payload): Promise<Response> {
  try {
    const inputs = await loadStandingsInputs(caller.asService, payload.courseId, payload.exclude)
    const computed = computeCourseStandings(inputs, 'staff')

    const stored = await caller.asService
      .from('course_standings')
      .select('student_id, standing, cum_correct, cum_points')
      .eq('course_id', payload.courseId)

    const before = new Map(
      (stored.data ?? []).map((r) => [
        r.student_id as string,
        { standing: r.standing as number, cumCorrect: r.cum_correct as number },
      ]),
    )

    const cutoff = inputs.cutoffTopN
    let shifted = 0
    let crossedCutoff = 0
    const movements: Array<{
      studentId: string
      displayName: string
      from: number | null
      to: number
      crossesCutoff: boolean
    }> = []

    for (const row of computed.rows) {
      const previous = before.get(row.studentId)
      if (!previous) continue
      if (previous.standing === row.standing) continue

      shifted += 1
      const wasAbove = cutoff !== null && previous.standing <= cutoff
      const nowAbove = cutoff !== null && row.standing <= cutoff
      const crosses = wasAbove !== nowAbove
      if (crosses) crossedCutoff += 1

      movements.push({
        studentId: row.studentId,
        displayName: row.displayName,
        from: previous.standing,
        to: row.standing,
        crossesCutoff: crosses,
      })
    }

    movements.sort((a, b) => Number(b.crossesCutoff) - Number(a.crossesCutoff) || a.to - b.to)

    return json({
      ok: true,
      studentsShifted: shifted,
      studentsCrossingCutoff: crossedCutoff,
      cutoffTopN: cutoff,
      // Capped for payload size; the two counts above are the full figures.
      movements: movements.slice(0, 50),
      eligibleQuizzes: computed.eligibility.filter((e) => e.eligible).length,
      excludedQuizzes: computed.eligibility.filter((e) => !e.eligible),
    })
  } catch (e) {
    return fail('ERR_PREVIEW_FAILED', e instanceof Error ? e.message : String(e), 500)
  }
}

/**
 * §7.4 — publishing writes an IMMUTABLE SNAPSHOT, not just a flag, so later
 * voids or settings changes do not silently alter what students already saw.
 * Re-publishing creates a new snapshot with its own timestamp.
 *
 * The snapshot is computed with the STUDENT audience, which holds out quizzes
 * some section has not yet delivered — otherwise Section A appears to have
 * banked points for a quiz Section B has not sat.
 */
async function publish(caller: Caller, payload: Payload): Promise<Response> {
  try {
    const inputs = await loadStandingsInputs(caller.asService, payload.courseId)

    // Materialise the staff view first, so the instructor's screen and the
    // published snapshot are computed from the same load.
    const staff = computeCourseStandings(inputs, 'staff')
    await writeStandings(caller.asService, payload.courseId, staff.rows)

    const student = computeCourseStandings(inputs, 'student')
    const heldBack = student.eligibility.filter((e) => e.reason === 'incomplete')

    const snapshot = await caller.asService
      .from('standings_snapshots')
      .insert({
        course_id: payload.courseId,
        published_by: caller.userId,
        payload: {
          rows: student.rows,
          cutoffTopN: inputs.cutoffTopN,
          eligibleQuizzes: student.eligibility.filter((e) => e.eligible).map((e) => e.quizId),
          heldBackQuizzes: heldBack.map((e) => e.quizId),
          dropLowestN: inputs.dropLowestN,
        },
      })
      .select('id, published_at')
      .single()

    if (snapshot.error) return fail('ERR_PUBLISH_FAILED', snapshot.error.message, 500)

    await caller.asService
      .from('course_settings')
      .update({ standings_published_at: snapshot.data.published_at })
      .eq('course_id', payload.courseId)

    await audit(caller, {
      action: 'standings.publish',
      courseId: payload.courseId,
      payload: {
        snapshotId: snapshot.data.id,
        students: student.rows.length,
        heldBackQuizzes: heldBack.length,
      },
    })

    return json({
      ok: true,
      snapshotId: snapshot.data.id,
      publishedAt: snapshot.data.published_at,
      students: student.rows.length,
      heldBackQuizzes: heldBack.length,
    })
  } catch (e) {
    return fail('ERR_PUBLISH_FAILED', e instanceof Error ? e.message : String(e), 500)
  }
}

/**
 * The instructor's standings view: the ranking, the cutoff line, near-boundary
 * flags, the accuracy-only shadow rank, and which quizzes each student dropped
 * (§6.5, §9.5).
 */
async function read(caller: Caller, payload: Payload): Promise<Response> {
  try {
    const audience = payload.audience ?? 'staff'
    const inputs = await loadStandingsInputs(caller.asService, payload.courseId)
    const computed = computeCourseStandings(inputs, audience)

    const flags = flagNearCutoff(computed.rows, inputs.cutoffTopN)

    // Titles for the dropped-quiz indicators, so the UI never has to guess.
    const quizTitles = await caller.asService
      .from('quizzes')
      .select('id, title, scheduled_for')
      .eq('course_id', payload.courseId)

    const titleById = new Map(
      (quizTitles.data ?? []).map((q) => [q.id as string, q.title as string]),
    )

    const rows = computed.rows.map((row: StandingRow) => ({
      ...row,
      cutoffFlag: flags.get(row.studentId) ?? null,
      droppedQuizzes: row.droppedQuizIds.map((id) => ({
        quizId: id,
        title: titleById.get(id) ?? 'Deleted quiz',
      })),
      // §6.5 — where the two rankings disagree is exactly who a contested
      // boundary is about.
      shadowDisagrees: row.standing !== row.accuracyOnlyRank,
    }))

    const snapshot = await caller.asService
      .from('standings_snapshots')
      .select('id, published_at')
      .eq('course_id', payload.courseId)
      .order('published_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    return json({
      ok: true,
      rows,
      cutoffTopN: inputs.cutoffTopN,
      dropLowestN: inputs.dropLowestN,
      standingsVisibility: inputs.standingsVisibility,
      dropWarning: computed.dropWarning,
      eligibility: computed.eligibility.map((e) => ({
        ...e,
        title: titleById.get(e.quizId) ?? null,
      })),
      lastPublished: snapshot.data
        ? { id: snapshot.data.id, publishedAt: snapshot.data.published_at }
        : null,
    })
  } catch (e) {
    return fail('ERR_READ_FAILED', e instanceof Error ? e.message : String(e), 500)
  }
}
