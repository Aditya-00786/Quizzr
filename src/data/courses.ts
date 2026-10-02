/**
 * Courses, settings, sections and members (PRD §9.1).
 *
 * Every write here is gated by has_capability() in RLS, so this layer does not
 * re-check permissions — it surfaces the database's refusal. Duplicating the
 * capability matrix in the client would give two places to keep in step.
 */

import { assertOk, supabase, UserError } from './client.ts'
import { uuidv7 } from '../core/ids.ts'

export interface Course {
  id: string
  courseCode: string
  courseName: string
  createdAt: string
}

export interface CourseSettings {
  courseId: string
  perQuizMarksEnabled: boolean
  perQuizMaxMarks: number | null
  cumulativeBonusEnabled: boolean
  dropLowestN: number
  cutoffTopN: number | null
  standingsVisibility: 'live' | 'on_publish'
  scheduleWindowWarnHours: number
}

export interface Section {
  id: string
  courseId: string
  name: string
  timetableNote: string | null
  rosterCount?: number | undefined
}

export type MemberRole = 'owner' | 'co_instructor' | 'ta'

export interface CourseMember {
  id: string
  courseId: string
  email: string
  role: MemberRole
  addedAt: string
}

export async function listCourses(): Promise<Course[]> {
  const rows = assertOk(
    await supabase
      .from('courses')
      .select('id, course_code, course_name, created_at')
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    'listCourses',
  )
  return rows.map((r) => ({
    id: r.id,
    courseCode: r.course_code,
    courseName: r.course_name,
    createdAt: r.created_at,
  }))
}

export async function getCourse(courseId: string): Promise<Course> {
  const r = assertOk(
    await supabase
      .from('courses')
      .select('id, course_code, course_name, created_at')
      .eq('id', courseId)
      .single(),
    'getCourse',
  )
  return {
    id: r.id,
    courseCode: r.course_code,
    courseName: r.course_name,
    createdAt: r.created_at,
  }
}

/**
 * Creating a course is one RPC, not three inserts.
 *
 * It writes the course, its settings and the creator's owner membership in a
 * single transaction. Doing it from the client cannot work: the RLS policy on
 * courses requires manage_course on a course that does not exist yet, so the
 * insert has nothing to authorise against. It also means a failure halfway
 * cannot leave a course its own creator is unable to see.
 */
export interface MyCourse {
  course_id: string
  course_code: string
  course_name: string
  role: 'owner' | 'co_instructor' | 'ta'
  section_count: number
  roster_count: number
  pending_requests: number
}

/** The courses this account owns, co-teaches or assists. Empty for a student. */
export async function myCourses(): Promise<MyCourse[]> {
  const { data, error } = await supabase.rpc('my_courses')
  if (error) throw new Error(`myCourses: ${error.message}`)
  return (data ?? []) as MyCourse[]
}

/**
 * Whether this account may create courses at all.
 *
 * Platform-level, so it does not come from `my_capabilities` — that answers
 * questions about one course, and this is the question of whether any course can
 * exist yet. The UI uses it to decide what to offer; the RPC enforces it
 * regardless (§3.1 leaves this unspecified — see the allowlist migration).
 */
export async function mayCreateCourses(): Promise<boolean> {
  const { data, error } = await supabase.rpc('may_create_courses')
  if (error) throw new Error(`mayCreateCourses: ${error.message}`)
  return data === true
}

export async function createCourse(input: {
  courseCode: string
  courseName: string
}): Promise<string> {
  const { data, error } = await supabase.rpc('create_course', {
    p_course_code: input.courseCode,
    p_course_name: input.courseName,
  })
  if (error) throw new Error(`createCourse: ${error.message}`)

  const result = data as { ok: boolean; courseId?: string; error?: string; detail?: string }
  if (!result.ok) {
    throw new UserError(explainCreateCourseError(result.error, result.detail), result.error)
  }
  return result.courseId!
}

function explainCreateCourseError(code: string | undefined, detail?: string): string {
  switch (code) {
    case 'ERR_NOT_PLATFORM_STAFF':
      return 'Your account is not allowed to create courses.'
    case 'ERR_MISSING_FIELDS':
      return 'Enter both a course code and a course name.'
    default:
      // The database's own text is the only clue to which constraint failed.
      return /duplicate key|unique/i.test(detail ?? '')
        ? 'A course with that code already exists.'
        : 'Could not create the course. Try again.'
  }
}

export async function getCourseSettings(courseId: string): Promise<CourseSettings> {
  const r = assertOk(
    await supabase.from('course_settings').select('*').eq('course_id', courseId).single(),
    'getCourseSettings',
  )
  return {
    courseId: r.course_id,
    perQuizMarksEnabled: r.per_quiz_marks_enabled,
    perQuizMaxMarks: r.per_quiz_max_marks,
    cumulativeBonusEnabled: r.cumulative_bonus_enabled,
    dropLowestN: r.drop_lowest_n,
    cutoffTopN: r.cutoff_top_n,
    standingsVisibility: r.standings_visibility,
    scheduleWindowWarnHours: r.schedule_window_warn_hours,
  }
}

export async function updateCourseSettings(
  courseId: string,
  patch: Partial<Omit<CourseSettings, 'courseId'>>,
): Promise<void> {
  const row: Record<string, unknown> = {}
  if (patch.perQuizMarksEnabled !== undefined) row.per_quiz_marks_enabled = patch.perQuizMarksEnabled
  if (patch.perQuizMaxMarks !== undefined) row.per_quiz_max_marks = patch.perQuizMaxMarks
  if (patch.cumulativeBonusEnabled !== undefined)
    row.cumulative_bonus_enabled = patch.cumulativeBonusEnabled
  if (patch.dropLowestN !== undefined) row.drop_lowest_n = patch.dropLowestN
  if (patch.cutoffTopN !== undefined) row.cutoff_top_n = patch.cutoffTopN
  if (patch.standingsVisibility !== undefined) row.standings_visibility = patch.standingsVisibility
  if (patch.scheduleWindowWarnHours !== undefined)
    row.schedule_window_warn_hours = patch.scheduleWindowWarnHours

  const { error } = await supabase.from('course_settings').update(row).eq('course_id', courseId)
  if (error) throw new Error(`updateCourseSettings: ${error.message}`)
}

export async function listSections(courseId: string): Promise<Section[]> {
  const rows = assertOk(
    await supabase
      .from('sections')
      .select('id, course_id, name, timetable_note')
      .eq('course_id', courseId)
      .is('deleted_at', null)
      .order('name'),
    'listSections',
  )

  // Roster counts come from a separate count-only query per section rather than
  // an embedded aggregate, because the roster policy differs by role and an
  // embed would silently return 0 for a TA instead of erroring.
  const counts = await Promise.all(
    rows.map(async (s) => {
      const { count } = await supabase
        .from('roster')
        .select('id', { count: 'exact', head: true })
        .eq('section_id', s.id)
        .is('removed_at', null)
      return count ?? 0
    }),
  )

  return rows.map((r, i) => ({
    id: r.id,
    courseId: r.course_id,
    name: r.name,
    timetableNote: r.timetable_note,
    rosterCount: counts[i],
  }))
}

export async function createSection(input: {
  courseId: string
  name: string
  timetableNote?: string
}): Promise<Section> {
  const r = assertOk(
    await supabase
      .from('sections')
      .insert({
        id: uuidv7(),
        course_id: input.courseId,
        name: input.name,
        timetable_note: input.timetableNote ?? null,
      })
      .select('id, course_id, name, timetable_note')
      .single(),
    'createSection',
  )
  return { id: r.id, courseId: r.course_id, name: r.name, timetableNote: r.timetable_note }
}

export async function renameSection(sectionId: string, name: string): Promise<void> {
  const { error } = await supabase.from('sections').update({ name }).eq('id', sectionId)
  if (error) throw new Error(`renameSection: ${error.message}`)
}

export async function listMembers(courseId: string): Promise<CourseMember[]> {
  const rows = assertOk(
    await supabase
      .from('course_members')
      .select('id, course_id, email, role, added_at')
      .eq('course_id', courseId)
      .order('added_at'),
    'listMembers',
  )
  return rows.map((r) => ({
    id: r.id,
    courseId: r.course_id,
    email: r.email,
    role: r.role,
    addedAt: r.added_at,
  }))
}

/**
 * Adding a member can fail with ERR_ROLE_CONFLICT when the email is on any
 * section's roster for this course (§3.2). That is a database constraint, and
 * the message is passed through rather than pre-empted: a client-side check
 * would need to read the whole roster, which a co-instructor can do but the
 * constraint covers regardless.
 */
export async function addMember(input: {
  courseId: string
  email: string
  role: MemberRole
}): Promise<void> {
  const { error } = await supabase.from('course_members').insert({
    id: uuidv7(),
    course_id: input.courseId,
    email: input.email.trim().toLowerCase(),
    role: input.role,
  })
  if (error) {
    if (/ERR_ROLE_CONFLICT/.test(error.message)) {
      throw new UserError(
        `${input.email} is on a roster for this course. A person cannot be both staff and a student here.`,
        'ERR_ROLE_CONFLICT',
      )
    }
    throw new Error(`addMember: ${error.message}`)
  }
}

export async function removeMember(memberId: string): Promise<void> {
  const { error } = await supabase.from('course_members').delete().eq('id', memberId)
  if (error) throw new Error(`removeMember: ${error.message}`)
}

/**
 * The signed-in user's capabilities for a course, read from the database rather
 * than inferred from a role name so the client and RLS cannot disagree.
 *
 * One call. This used to fan out into twelve has_capability() round trips, one
 * per capability, which is presumably why every screen bypassed it and inlined
 * my_capabilities() instead — and those inline copies were the actual problem:
 * five of them, sharing one react-query key, disagreeing about whether the
 * result was a Set or an array. Whichever request landed first decided the
 * shape and the others called a method that did not exist.
 *
 * So the shape is fixed here, as a plain array, and every caller uses this.
 * `includes` over `has` costs nothing at twelve entries.
 */
export async function myCapabilities(courseId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('my_capabilities', { p_course_id: courseId })
  if (error) throw new Error(`myCapabilities: ${error.message}`)
  return (data ?? []) as string[]
}
