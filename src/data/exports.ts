/**
 * CSV exports (PRD §9.6).
 *
 * Owner and co-instructor only. §3.1 is explicit that this restriction limits
 * BULK EXPORT, not knowledge — a TA reads the same figures in the analytics
 * grid. What it stops is 300 students' marks and emails leaving the system as a
 * file.
 *
 * The capability is checked here for the UI's benefit, but the real control is
 * that the queries below read tables a TA cannot read in bulk anyway. Nothing
 * relies on this check alone.
 */

import { supabase } from './client.ts'
import {
  buildCourseCsv,
  buildSessionCsv,
  exportFilename,
  type CourseExportRow,
  type SessionExportRow,
} from '../core/csv.ts'
import { getSessionResults } from './voids.ts'
import { readStandings } from './standings.ts'

export interface ExportFile {
  filename: string
  content: string
  rowCount: number
}

async function requireExportCapability(courseId: string): Promise<void> {
  const { data } = await supabase.rpc('has_capability', {
    p_course_id: courseId,
    p_capability: 'export_csv',
  })
  if (data !== true) {
    throw Object.assign(
      new Error('Exporting is for owners and co-instructors. The same figures are in the grid.'),
      { code: 'ERR_FORBIDDEN' },
    )
  }
}

export async function exportSessionCsv(sessionId: string): Promise<ExportFile> {
  const session = await supabase
    .from('sessions')
    .select('id, join_code, started_at, sections(name), quizzes(title, course_id, courses(course_code))')
    .eq('id', sessionId)
    .single()
  if (session.error) throw new Error(`exportSessionCsv: ${session.error.message}`)

  const quiz = session.data.quizzes as unknown as {
    title: string
    course_id: string
    courses: { course_code: string }
  }
  const section = session.data.sections as unknown as { name: string }

  await requireExportCapability(quiz.course_id)

  const grid = await getSessionResults(sessionId)

  // Identity columns come from the roster, which is authoritative in exports
  // (§8.4) — never the public display name.
  const roster = await supabase
    .from('roster')
    .select('id, student_name, bits_id, email, sections!roster_section_id_course_id_fkey(name)')
    .in('id', grid.rows.map((r) => r.studentId))
  if (roster.error) throw new Error(`exportSessionCsv.roster: ${roster.error.message}`)

  const byId = new Map(
    (roster.data ?? []).map((r) => [
      r.id as string,
      {
        studentName: r.student_name as string,
        bitsId: r.bits_id as string | null,
        email: r.email as string,
        section: ((r.sections as unknown as { name: string } | null)?.name ?? section.name) as string,
      },
    ]),
  )

  const rows: SessionExportRow[] = grid.rows.map((row) => {
    const identity = byId.get(row.studentId)
    const counted = row.cells.filter((c) => c.state !== 'voided')
    const attempted = counted.filter((c) => c.state === 'correct' || c.state === 'incorrect').length

    return {
      studentName: identity?.studentName ?? row.studentName,
      bitsId: identity?.bitsId ?? null,
      email: identity?.email ?? '',
      section: identity?.section ?? section.name,
      correctCount: row.correctCount,
      attemptedCount: attempted,
      accuracyPct:
        counted.length > 0 ? Math.round((row.correctCount / counted.length) * 1000) / 10 : null,
      sessionMarks: row.sessionMarks,
      totalPoints: row.totalPoints,
      totalTimeMs: 0,
      sessionRank: row.sessionRank,
      perQuestion: row.cells.map((c) => ({
        result: c.state,
        points: c.pointsAwarded,
        elapsedMs: c.elapsedMs,
      })),
    }
  })

  // total_time_ms is stored per participant rather than derivable from the grid.
  const times = await supabase
    .from('session_participants')
    .select('student_id, total_time_ms')
    .eq('session_id', sessionId)
  const timeById = new Map(
    (times.data ?? []).map((t) => [t.student_id as string, t.total_time_ms as number]),
  )
  for (const [i, row] of grid.rows.entries()) {
    rows[i]!.totalTimeMs = timeById.get(row.studentId) ?? 0
  }

  const content = buildSessionCsv(
    grid.questions.map((q) => ({
      orderIndex: q.orderIndex,
      voided: q.voided,
      delivered: q.delivered,
    })),
    rows,
  )

  return {
    filename: exportFilename(
      [quiz.courses.course_code, quiz.title, section.name],
      session.data.started_at ?? new Date().toISOString(),
    ),
    content,
    rowCount: rows.length,
  }
}

export async function exportCourseCsv(courseId: string): Promise<ExportFile> {
  await requireExportCapability(courseId)

  const course = await supabase
    .from('courses')
    .select('course_code')
    .eq('id', courseId)
    .single()
  if (course.error) throw new Error(`exportCourseCsv: ${course.error.message}`)

  const view = await readStandings(courseId, 'staff')

  const roster = await supabase
    .from('roster')
    .select('id, student_name, bits_id, email, sections!roster_section_id_course_id_fkey(name)')
    .eq('course_id', courseId)
    .is('removed_at', null)
  if (roster.error) throw new Error(`exportCourseCsv.roster: ${roster.error.message}`)

  const byId = new Map(
    (roster.data ?? []).map((r) => [
      r.id as string,
      {
        studentName: r.student_name as string,
        bitsId: r.bits_id as string | null,
        email: r.email as string,
        section: (r.sections as unknown as { name: string } | null)?.name ?? '',
      },
    ]),
  )

  const rows: CourseExportRow[] = view.rows.map((row) => {
    const identity = byId.get(row.studentId)
    return {
      studentName: identity?.studentName ?? row.displayName,
      bitsId: identity?.bitsId ?? null,
      email: identity?.email ?? '',
      section: identity?.section ?? '',
      quizzesEligible: row.quizzesEligible,
      quizzesAttended: row.quizzesAttended,
      quizzesDropped: row.quizzesDropped,
      cumCorrect: row.cumCorrect,
      cumPoints: row.cumPoints,
      meanRank: row.meanRank,
      standing: row.standing,
      accuracyOnlyRank: row.accuracyOnlyRank,
      aboveCutoff: view.cutoffTopN === null ? null : row.standing <= view.cutoffTopN,
    }
  })

  return {
    filename: exportFilename(
      [course.data.course_code, 'standings'],
      new Date().toISOString(),
    ),
    content: buildCourseCsv(rows),
    rowCount: rows.length,
  }
}

/**
 * Hands the file to the browser.
 *
 * Kept in data/ rather than a component because it touches the DOM in a way no
 * component should: creating and revoking an object URL is I/O, not rendering.
 */
export function downloadCsv(file: ExportFile): void {
  // A UTF-8 BOM, written as an escape rather than a literal character: Excel
  // misreads a UTF-8 CSV without it, and an invisible byte in source is exactly
  // the kind of thing that gets "cleaned up" by a later edit.
  const blob = new Blob(['\ufeff' + file.content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = file.filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
