/**
 * Course standings: loading the world, calling core/, writing the result
 * (PRD §6.4, §7.4).
 *
 * The risk register rates a wrong slot set as "High — silently wrong marks" and
 * calls tests 34–36 the most important in the suite. Those tests exercise
 * core/quizSlots and core/standings directly. This module's only job is to
 * assemble honest inputs for them and store what comes back — every decision
 * about what counts lives in core/.
 *
 * The one thing to be careful about here is EXCLUSION. A deletion preview and a
 * real recompute must agree exactly, so both go through the same load path with
 * the same `exclude` set rather than one of them special-casing anything.
 */

import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { buildQuizSlots } from '../../../src/core/quizSlots.ts'
import { computeStandings, validateDropLowestN } from '../../../src/core/standings.ts'
import type {
  DeliveryInput,
  DeliveryResult,
  QuizInput,
  QuizSlot,
  SectionMembership,
  SessionState,
  StandingRow,
  StudentInput,
} from '../../../src/core/types.ts'

export interface Exclusion {
  quizIds?: string[]
  sessionIds?: string[]
}

export interface StandingsInputs {
  sectionIds: string[]
  quizzes: QuizInput[]
  students: StudentInput[]
  results: DeliveryResult[]
  dropLowestN: number
  cutoffTopN: number | null
  standingsVisibility: 'live' | 'on_publish'
}

/**
 * Reads everything the standings depend on.
 *
 * `exclude` removes quizzes or sessions as if they were deleted, which is how a
 * deletion impact preview is computed — the same code path, so the preview
 * cannot disagree with what deletion actually does (§10, test 46).
 */
export async function loadStandingsInputs(
  service: SupabaseClient,
  courseId: string,
  exclude: Exclusion = {},
): Promise<StandingsInputs> {
  const excludedQuizzes = new Set(exclude.quizIds ?? [])
  const excludedSessions = new Set(exclude.sessionIds ?? [])

  const settings = await service
    .from('course_settings')
    .select('drop_lowest_n, cutoff_top_n, standings_visibility')
    .eq('course_id', courseId)
    .maybeSingle()

  const sections = await service
    .from('sections')
    .select('id')
    .eq('course_id', courseId)
    .is('deleted_at', null)
  if (sections.error) throw new Error(`loadStandings.sections: ${sections.error.message}`)

  const quizRows = await service
    .from('quizzes')
    .select(
      'id, scheduled_for, created_at, counts_toward_standings, deleted_at, sessions(id, section_id, state, ended_at, deleted_at)',
    )
    .eq('course_id', courseId)
  if (quizRows.error) throw new Error(`loadStandings.quizzes: ${quizRows.error.message}`)

  // A quiz counts as fully voided when every question that was delivered in
  // every one of its sessions is voided (§6.4). Read once for the whole course
  // rather than per quiz, to keep this a fixed number of round trips.
  const voidState = await service
    .from('session_questions')
    .select('session_id, started_at, voided_at')
  if (voidState.error) throw new Error(`loadStandings.voids: ${voidState.error.message}`)

  const perSession = new Map<string, { delivered: number; voided: number }>()
  for (const row of voidState.data ?? []) {
    if (row.started_at === null) continue
    const entry = perSession.get(row.session_id as string) ?? { delivered: 0, voided: 0 }
    entry.delivered += 1
    if (row.voided_at !== null) entry.voided += 1
    perSession.set(row.session_id as string, entry)
  }

  const quizzes: QuizInput[] = (quizRows.data ?? [])
    .filter((q) => !excludedQuizzes.has(q.id as string))
    .map((q) => {
      const sessions = ((q.sessions ?? []) as Array<Record<string, unknown>>).filter(
        (s) => s.deleted_at === null && !excludedSessions.has(s.id as string),
      )

      const deliveries: DeliveryInput[] = sessions.map((s) => {
        const counts = perSession.get(s.id as string)
        return {
          sessionId: s.id as string,
          sectionId: s.section_id as string,
          state: s.state as SessionState,
          // A delivery with nothing delivered is not "fully voided" — it simply
          // has not happened, which classifyQuiz handles through its state.
          fullyVoided: counts !== undefined && counts.delivered > 0 && counts.voided === counts.delivered,
        }
      })

      // The quiz date orders drop-lowest deterministically (§6.4 step 2). Prefer
      // the scheduled time; fall back to when it was actually delivered, then to
      // creation, so the ordering is always total.
      const endedAt = sessions
        .map((s) => s.ended_at as string | null)
        .filter((d): d is string => d !== null)
        .sort()[0]

      return {
        quizId: q.id as string,
        quizDate: (q.scheduled_for as string | null) ?? endedAt ?? (q.created_at as string),
        countsTowardStandings: q.counts_toward_standings as boolean,
        deleted: q.deleted_at !== null,
        deliveries,
      }
    })

  // Roster plus section history, so each quiz is evaluated against the section
  // the student held on that quiz's date (§3.4.3, test 42).
  const roster = await service
    .from('roster')
    .select('id, display_name, student_name, section_id, added_at, removed_at')
    .eq('course_id', courseId)
    .is('removed_at', null)
  if (roster.error) throw new Error(`loadStandings.roster: ${roster.error.message}`)

  // Scoped by an inner join on the course rather than by a list of roster ids.
  // Passing 400 identifiers through a query string is ~15 KB of URL, which
  // PostgREST answers with 414 URI Too Long — found by the Phase 5 load test,
  // and invisible at pilot scale.
  const history = await service
    .from('roster_section_history')
    .select('roster_id, section_id, from_at, to_at, roster!inner(course_id)')
    .eq('roster.course_id', courseId)
  if (history.error) throw new Error(`loadStandings.history: ${history.error.message}`)

  const historyByStudent = new Map<string, SectionMembership[]>()
  for (const h of history.data ?? []) {
    const list = historyByStudent.get(h.roster_id as string) ?? []
    list.push({
      sectionId: h.section_id as string,
      fromAt: h.from_at as string,
      toAt: h.to_at as string | null,
    })
    historyByStudent.set(h.roster_id as string, list)
  }

  const students: StudentInput[] = (roster.data ?? []).map((r) => {
    const membership = (historyByStudent.get(r.id as string) ?? []).sort((a, b) =>
      a.fromAt.localeCompare(b.fromAt),
    )
    return {
      studentId: r.id as string,
      displayName: (r.student_name ?? r.display_name) as string,
      // A roster row always has at least one history row (a trigger writes it),
      // but fall back to the current section rather than trusting that here.
      sectionHistory:
        membership.length > 0
          ? membership
          : [{ sectionId: r.section_id as string, fromAt: r.added_at as string, toAt: null }],
    }
  })

  const participants = await service
    .from('session_participants')
    .select('session_id, student_id, correct_count, total_points, total_time_ms, session_rank, sessions!inner(quiz_id, deleted_at)')
    .not('session_rank', 'is', null)
  if (participants.error) throw new Error(`loadStandings.participants: ${participants.error.message}`)

  const sessionIdsInCourse = new Set(
    quizzes.flatMap((q) => q.deliveries.map((d) => d.sessionId)),
  )

  const results: DeliveryResult[] = (participants.data ?? [])
    .filter((p) => sessionIdsInCourse.has(p.session_id as string))
    .map((p) => ({
      sessionId: p.session_id as string,
      studentId: p.student_id as string,
      correctCount: p.correct_count as number,
      totalPoints: p.total_points as number,
      totalTimeMs: p.total_time_ms as number,
      sessionRank: p.session_rank as number,
    }))

  return {
    sectionIds: (sections.data ?? []).map((s) => s.id as string),
    quizzes,
    students,
    results,
    dropLowestN: (settings.data?.drop_lowest_n ?? 0) as number,
    cutoffTopN: (settings.data?.cutoff_top_n ?? null) as number | null,
    standingsVisibility: (settings.data?.standings_visibility ?? 'on_publish') as
      | 'live'
      | 'on_publish',
  }
}

export interface ComputedStandings {
  rows: StandingRow[]
  slotsByStudent: Map<string, QuizSlot[]>
  eligibility: Array<{ quizId: string; eligible: boolean; reason?: string }>
  dropWarning: string | null
}

/** Assembles quiz slots and ranks them. All arithmetic is core/'s. */
export function computeCourseStandings(
  inputs: StandingsInputs,
  audience: 'staff' | 'student',
): ComputedStandings {
  const { eligibility, slotsByStudent } = buildQuizSlots({
    students: inputs.students,
    quizzes: inputs.quizzes,
    sectionIds: inputs.sectionIds,
    results: inputs.results,
    audience,
  })

  const eligibleCount = eligibility.filter((e) => e.eligible).length

  // §6.4 caps drop_lowest_n below the eligible quiz count. Rather than refusing
  // to compute — which would leave an instructor with no standings at all — the
  // cap is applied and the fact is reported.
  const check = validateDropLowestN(inputs.dropLowestN, eligibleCount)
  const effectiveDrop = check.ok ? inputs.dropLowestN : Math.max(0, eligibleCount - 1)
  const dropWarning = check.ok
    ? null
    : `drop_lowest_n is ${inputs.dropLowestN} but only ${eligibleCount} quizzes count; used ${effectiveDrop}.`

  const rows = computeStandings({
    students: inputs.students,
    slotsByStudent,
    config: { dropLowestN: effectiveDrop, audience },
  })

  return { rows, slotsByStudent, eligibility, dropWarning }
}

/** Materialises the staff view into course_standings (§11). */
export async function writeStandings(
  service: SupabaseClient,
  courseId: string,
  rows: StandingRow[],
): Promise<number> {
  const computedAt = new Date().toISOString()

  const payload = rows.map((r) => ({
    course_id: courseId,
    student_id: r.studentId,
    quizzes_eligible: r.quizzesEligible,
    quizzes_attended: r.quizzesAttended,
    quizzes_dropped: r.quizzesDropped,
    dropped_quiz_ids: r.droppedQuizIds,
    cum_correct: r.cumCorrect,
    cum_points: r.cumPoints,
    mean_rank: r.meanRank,
    standing: r.standing,
    accuracy_only_rank: r.accuracyOnlyRank,
    computed_at: computedAt,
  }))

  // Students no longer on the roster must not keep a stale standing. Done by
  // RPC rather than a not-in filter: the id list would be the same 15 KB of URL
  // that broke the history read, and the database can determine staleness
  // itself from the roster.
  const pruned = await service.rpc('prune_course_standings', { p_course_id: courseId })
  if (pruned.error) throw new Error(`writeStandings.prune: ${pruned.error.message}`)

  for (let i = 0; i < payload.length; i += 200) {
    const chunk = payload.slice(i, i + 200)
    const written = await service
      .from('course_standings')
      .upsert(chunk, { onConflict: 'course_id,student_id' })
    if (written.error) throw new Error(`writeStandings: ${written.error.message}`)
  }

  return payload.length
}
