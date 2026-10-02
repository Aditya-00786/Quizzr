/**
 * Roster reads and writes (PRD §9.1, §3.4).
 *
 * The CSV pipeline is: papaparse in the UI → core/roster.buildRosterPreview →
 * explicit confirmation → bulkUpsert here. Derivation itself lives in core/ and
 * never runs in this layer, so the same rules apply to a CSV upload and to an
 * approved access request.
 */

import { assertOk, supabase, UserError } from './client.ts'
import { uuidv7 } from '../core/ids.ts'
import { toPublicDisplayName } from '../core/roster.ts'

export interface RosterEntry {
  id: string
  courseId: string
  sectionId: string
  sectionName?: string | undefined
  studentName: string
  bitsId: string | null
  email: string
  displayName: string
  addedVia: 'csv' | 'manual' | 'access_request'
  addedAt: string
  removedAt: string | null
}

/**
 * A PostgREST embed is typed as an array even when the relationship is
 * many-to-one, so the shape has to be normalised rather than asserted.
 */
function embeddedName(embed: unknown): string | undefined {
  if (Array.isArray(embed)) return (embed[0] as { name?: string } | undefined)?.name
  return (embed as { name?: string } | null)?.name
}

export async function listRoster(
  courseId: string,
  options: { sectionId?: string; includeRemoved?: boolean } = {},
): Promise<RosterEntry[]> {
  let query = supabase
    .from('roster')
    .select(
      // The FK constraint is named explicitly because roster has TWO foreign
      // keys to sections — (section_id, course_id) and moved_from_section_id —
      // and an unqualified embed makes PostgREST return 300 Multiple Choices.
      'id, course_id, section_id, student_name, bits_id, email, display_name, added_via, added_at, removed_at, sections!roster_section_id_course_id_fkey(name)',
    )
    .eq('course_id', courseId)

  if (options.sectionId) query = query.eq('section_id', options.sectionId)
  if (!options.includeRemoved) query = query.is('removed_at', null)

  const rows = assertOk(await query.order('student_name'), 'listRoster')

  return rows.map((r) => ({
    id: r.id,
    courseId: r.course_id,
    sectionId: r.section_id,
    sectionName: embeddedName(r.sections),
    studentName: r.student_name,
    bitsId: r.bits_id,
    email: r.email,
    displayName: r.display_name,
    addedVia: r.added_via,
    addedAt: r.added_at,
    removedAt: r.removed_at,
  }))
}

export interface RosterUpsertRow {
  studentName: string
  bitsId: string | null
  email: string
}

export interface RosterUpsertResult {
  inserted: number
  conflicted: Array<{ email: string; reason: string }>
}

/**
 * Bulk upsert on (course_id, email) — §9.1.
 *
 * Rows are written one statement per chunk, and a chunk that fails is retried
 * row by row so a single ERR_ROLE_CONFLICT cannot silently discard the other 299
 * students. "Zero silent drops" (§3.4.3 AC) has to hold at the write, not only
 * in the preview.
 */
export async function bulkUpsertRoster(input: {
  courseId: string
  sectionId: string
  rows: readonly RosterUpsertRow[]
}): Promise<RosterUpsertResult> {
  const payload = input.rows.map((r) => ({
    id: uuidv7(),
    course_id: input.courseId,
    section_id: input.sectionId,
    student_name: r.studentName,
    bits_id: r.bitsId,
    email: r.email.toLowerCase(),
    display_name: toPublicDisplayName(r.studentName),
    added_via: 'csv' as const,
  }))

  const conflicted: RosterUpsertResult['conflicted'] = []
  let inserted = 0
  const CHUNK = 100

  for (let i = 0; i < payload.length; i += CHUNK) {
    const chunk = payload.slice(i, i + CHUNK)
    const { error } = await supabase
      .from('roster')
      .upsert(chunk, { onConflict: 'course_id,email', ignoreDuplicates: false })

    if (!error) {
      inserted += chunk.length
      continue
    }

    // Fall back to per-row writes so the failure is attributable.
    for (const row of chunk) {
      const single = await supabase
        .from('roster')
        .upsert(row, { onConflict: 'course_id,email', ignoreDuplicates: false })
      if (single.error) {
        conflicted.push({
          email: row.email,
          reason: /ERR_ROLE_CONFLICT/.test(single.error.message)
            ? 'Holds a staff role on this course (§3.2)'
            : single.error.message,
        })
      } else {
        inserted += 1
      }
    }
  }

  return { inserted, conflicted }
}

/** Add one student by hand (§9.1). */
export async function addRosterEntry(input: {
  courseId: string
  sectionId: string
  studentName: string
  bitsId: string | null
  email: string
}): Promise<void> {
  const { error } = await supabase.from('roster').insert({
    id: uuidv7(),
    course_id: input.courseId,
    section_id: input.sectionId,
    student_name: input.studentName,
    bits_id: input.bitsId,
    email: input.email.trim().toLowerCase(),
    display_name: toPublicDisplayName(input.studentName),
    added_via: 'manual',
  })
  if (error) {
    if (/ERR_ROLE_CONFLICT/.test(error.message)) {
      throw new UserError(
        `${input.email} holds a staff role on this course, so they cannot also be a student here.`,
        'ERR_ROLE_CONFLICT',
      )
    }
    throw new Error(`addRosterEntry: ${error.message}`)
  }
}

/**
 * Move a student between sections (§3.4.3). The section history row is written
 * by a database trigger, so no write path can move a student without leaving a
 * record.
 */
export async function moveStudentToSection(rosterId: string, sectionId: string): Promise<void> {
  const current = assertOk(
    await supabase.from('roster').select('section_id').eq('id', rosterId).single(),
    'moveStudentToSection.read',
  )

  const { error } = await supabase
    .from('roster')
    .update({ section_id: sectionId, moved_from_section_id: current.section_id })
    .eq('id', rosterId)
  if (error) throw new Error(`moveStudentToSection: ${error.message}`)
}

/** Soft removal — historical answers are retained (§9.1). */
export async function removeStudent(rosterId: string): Promise<void> {
  const { error } = await supabase
    .from('roster')
    .update({ removed_at: new Date().toISOString() })
    .eq('id', rosterId)
  if (error) throw new Error(`removeStudent: ${error.message}`)
}

export async function restoreStudent(rosterId: string): Promise<void> {
  const { error } = await supabase.from('roster').update({ removed_at: null }).eq('id', rosterId)
  if (error) throw new Error(`restoreStudent: ${error.message}`)
}
