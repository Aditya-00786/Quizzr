/**
 * Course standings, publication and deletion (PRD §6.4, §6.5, §7.4, §10).
 *
 * Acceptance test 46 is the Phase 4 exit criterion: "Deleting a quiz recomputes
 * standings and reports how many students' standing shifts."
 *
 * This suite builds its own fixture rather than using the shared harness,
 * because standings arithmetic only means something with controlled numbers:
 * two sections, four students, three quizzes, results written directly so every
 * expected value below can be worked out by hand.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminClient, ANON_KEY, PASSWORD, SUPABASE_URL } from './harness.ts'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const admin = adminClient()
const PREFIX = 'quizzr-standings-harness'
const DOMAIN = 'goa.bits-pilani.ac.in'

interface Fixture {
  courseId: string
  sectionA: string
  sectionB: string
  quizIds: string[]
  sessionIds: Record<string, { A: string; B: string }>
  students: Record<string, string>
  owner: SupabaseClient
  ownerEmail: string
  studentClient: SupabaseClient
}

let fx: Fixture

/**
 * Four students, two sections, three quizzes delivered by both sections.
 *
 * Correct counts are chosen so that dropping the lowest changes the order:
 *
 *   quiz            asha  bilal  chandni  dev
 *   Q1 (both secs)     9      8        7     6
 *   Q2 (both secs)     4      9        7     6
 *   Q3 (both secs)     9      4        7     6
 *
 * With drop-lowest 0: asha 22, bilal 21, chandni 21, dev 18.
 * With drop-lowest 1: asha 18, bilal 17, chandni 14, dev 12.
 */
const SCORES: Record<string, number[]> = {
  asha: [9, 4, 9],
  bilal: [8, 9, 4],
  chandni: [7, 7, 7],
  dev: [6, 6, 6],
}

/**
 * An Edge Function response. Indexing returns `any` deliberately: these are
 * untyped JSON payloads, and asserting a shape here would only duplicate the
 * assertions the tests themselves make.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonObject = Record<string, any>

async function one<T>(
  p: PromiseLike<{ data: T; error: { message: string } | null }>,
  label: string,
): Promise<NonNullable<T>> {
  const r = await p
  if (r.error) throw new Error(`${label}: ${r.error.message}`)
  if (r.data === null || r.data === undefined) throw new Error(`${label}: no data returned`)
  return r.data as NonNullable<T>
}

async function seedStandings(): Promise<Fixture> {
  await cleanup()

  const stamp = Date.now().toString().slice(-6)
  const ownerEmail = `stown.${stamp}@${DOMAIN}`

  await admin.auth.admin.createUser({
    email: ownerEmail,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'Standings Owner' },
  })

  const course = await one(
    admin
      .from('courses')
      .insert({ course_code: `${PREFIX}-${stamp}`, course_name: 'Standings fixture' })
      .select('id')
      .single(),
    'course',
  )
  await one(
    admin
      .from('course_settings')
      .insert({ course_id: course.id, cutoff_top_n: 2, drop_lowest_n: 0 })
      .select('course_id')
      .single(),
    'settings',
  )
  await one(
    admin
      .from('course_members')
      .insert({ course_id: course.id, email: ownerEmail, role: 'owner' })
      .select('id')
      .single(),
    'member',
  )

  const sections = await one(
    admin
      .from('sections')
      .insert([
        { course_id: course.id, name: 'A' },
        { course_id: course.id, name: 'B' },
      ])
      .select('id, name'),
    'sections',
  )
  const sectionA = sections.find((s) => s.name === 'A')!.id as string
  const sectionB = sections.find((s) => s.name === 'B')!.id as string

  // Two students per section.
  const roster = await one(
    admin
      .from('roster')
      .insert([
        { course_id: course.id, section_id: sectionA, student_name: 'Asha', email: `sta.${stamp}@${DOMAIN}`, display_name: 'Asha K.', added_via: 'csv' },
        { course_id: course.id, section_id: sectionA, student_name: 'Bilal', email: `stb.${stamp}@${DOMAIN}`, display_name: 'Bilal R.', added_via: 'csv' },
        { course_id: course.id, section_id: sectionB, student_name: 'Chandni', email: `stc.${stamp}@${DOMAIN}`, display_name: 'Chandni S.', added_via: 'csv' },
        { course_id: course.id, section_id: sectionB, student_name: 'Dev', email: `std.${stamp}@${DOMAIN}`, display_name: 'Dev P.', added_via: 'csv' },
      ])
      .select('id, student_name'),
    'roster',
  )
  const students: Record<string, string> = {}
  for (const r of roster) students[(r.student_name as string).toLowerCase()] = r.id as string

  // One bank with 10 questions, so a correct count of 9 is meaningful.
  const bank = await one(
    admin.from('question_banks').insert({ course_id: course.id, title: 'B' }).select('id').single(),
    'bank',
  )
  const version = await one(
    admin.from('bank_versions').insert({ bank_id: bank.id, version_no: 0 }).select('id').single(),
    'version',
  )
  const questionIds: string[] = []
  for (let i = 0; i < 10; i++) {
    const q = await one(
      admin
        .from('questions')
        .insert({ bank_version_id: version.id, order_index: i, text_md: `Q${i + 1}` })
        .select('id')
        .single(),
      'question',
    )
    await one(
      admin
        .from('question_options')
        .insert([
          { question_id: q.id, order_index: 0, text_md: 'right', is_correct: true },
          { question_id: q.id, order_index: 1, text_md: 'wrong', is_correct: false },
        ])
        .select('id'),
      'options',
    )
    questionIds.push(q.id as string)
  }
  await one(
    admin
      .from('bank_versions')
      .update({ is_published: true, published_at: new Date().toISOString() })
      .eq('id', version.id)
      .select('id')
      .single(),
    'publish',
  )

  // Three quizzes, each delivered by both sections and ENDED.
  const quizIds: string[] = []
  const sessionIds: Record<string, { A: string; B: string }> = {}

  for (let qi = 0; qi < 3; qi++) {
    const scheduledFor = new Date(Date.UTC(2026, 7, 10 + qi * 7, 9, 0, 0)).toISOString()
    const quiz = await one(
      admin
        .from('quizzes')
        .insert({
          course_id: course.id,
          title: `Quiz ${qi + 1}`,
          bank_version_id: version.id,
          scheduled_for: scheduledFor,
          state: 'complete',
          // The fixture delivers all ten below, so the count matches.
          question_count: 10,
        })
        .select('id')
        .single(),
      'quiz',
    )
    quizIds.push(quiz.id as string)

    const made: Record<'A' | 'B', string> = { A: '', B: '' }
    for (const [label, sectionId] of [['A', sectionA], ['B', sectionB]] as const) {
      const session = await one(
        admin
          .from('sessions')
          .insert({
            quiz_id: quiz.id,
            section_id: sectionId,
            join_code: `SQ${qi}${label}ZZ`.slice(0, 6).toUpperCase(),
            state: 'ENDED',
            started_at: scheduledFor,
            ended_at: scheduledFor,
          })
          .select('id')
          .single(),
        'session',
      )
      made[label] = session.id as string

      // All ten questions delivered, none voided.
      await one(
        admin
          .from('session_questions')
          .insert(
            questionIds.map((qid, i) => ({
              session_id: session.id,
              question_id: qid,
              order_index: i,
              started_at: scheduledFor,
              closed_at: scheduledFor,
              snapshot: { textMd: `Q${i + 1}`, timeLimitMs: 30000, basePoints: 1000, options: [] },
            })),
          )
          .select('session_id'),
        'session_questions',
      )
    }
    sessionIds[quiz.id as string] = made

    // Results written directly: this suite tests slot assembly and ranking, not
    // scoring, and controlled numbers make every expectation checkable by hand.
    for (const [name, scores] of Object.entries(SCORES)) {
      const inA = name === 'asha' || name === 'bilal'
      const sessionId = inA ? made.A : made.B
      const correct = scores[qi]!
      await one(
        admin
          .from('session_participants')
          .insert({
            session_id: sessionId,
            student_id: students[name]!,
            display_name: name,
            correct_count: correct,
            total_points: correct * 100,
            total_time_ms: correct * 1000,
            // Rank within the section: two students each, higher correct first.
            session_rank: rankWithinSection(name, qi),
          })
          .select('student_id')
          .single(),
        'participant',
      )
    }
  }

  const owner = createClient(SUPABASE_URL(), ANON_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  await owner.auth.signInWithPassword({ email: ownerEmail, password: PASSWORD })

  // A student client, for the visibility tests.
  await admin.auth.admin.createUser({
    email: `sta.${stamp}@${DOMAIN}`,
    password: PASSWORD,
    email_confirm: true,
  })
  const studentClient = createClient(SUPABASE_URL(), ANON_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  await studentClient.auth.signInWithPassword({ email: `sta.${stamp}@${DOMAIN}`, password: PASSWORD })

  return {
    courseId: course.id as string,
    sectionA,
    sectionB,
    quizIds,
    sessionIds,
    students,
    owner,
    ownerEmail,
    studentClient,
  }
}

function rankWithinSection(name: string, quizIndex: number): number {
  const pairs: Record<string, string> = { asha: 'bilal', bilal: 'asha', chandni: 'dev', dev: 'chandni' }
  const mine = SCORES[name]![quizIndex]!
  const theirs = SCORES[pairs[name]!]![quizIndex]!
  return mine >= theirs ? 1 : 2
}

async function cleanup(): Promise<void> {
  await admin.from('courses').delete().like('course_code', `${PREFIX}%`)
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
  for (const u of data?.users ?? []) {
    if (/^st[a-z]\.\d{6}@/.test(u.email ?? '') || /^stown\./.test(u.email ?? '')) {
      await admin.auth.admin.deleteUser(u.id)
    }
  }
}

async function standings(
  action: string,
  body: Record<string, unknown> = {},
): Promise<JsonObject> {
  const { data, error } = await fx.owner.functions.invoke('recompute_standings', {
    body: { action, courseId: fx.courseId, ...body },
  })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        return (await context.json()) as Record<string, unknown>
      } catch {
        return { ok: false, error: error.message }
      }
    }
    return { ok: false, error: error.message }
  }
  return data as Record<string, unknown>
}

async function deleteEntity(body: Record<string, unknown>): Promise<JsonObject> {
  const { data, error } = await fx.owner.functions.invoke('delete_entity', { body })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        return (await context.json()) as Record<string, unknown>
      } catch {
        return { ok: false, error: error.message }
      }
    }
    return { ok: false, error: error.message }
  }
  return data as Record<string, unknown>
}

beforeAll(async () => {
  fx = await seedStandings()
}, 120_000)

afterAll(async () => {
  await cleanup()
}, 60_000)

describe('34-36. slot assembly over real data', () => {
  it('gives every student one slot per quiz, from their own section', async () => {
    const result = await standings('recompute')
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.students).toBe(4)
    expect(result.eligibleQuizzes).toBe(3)

    const { data } = await admin
      .from('course_standings')
      .select('student_id, quizzes_eligible, quizzes_attended, cum_correct')
      .eq('course_id', fx.courseId)

    for (const row of data ?? []) {
      // Three quizzes, all delivered by both sections, all attended.
      expect(row.quizzes_eligible).toBe(3)
      expect(row.quizzes_attended).toBe(3)
    }

    const byStudent = new Map(
      (data ?? []).map((r) => [r.student_id as string, r.cum_correct as number]),
    )
    expect(byStudent.get(fx.students.asha!)).toBe(22)
    expect(byStudent.get(fx.students.bilal!)).toBe(21)
    expect(byStudent.get(fx.students.chandni!)).toBe(21)
    expect(byStudent.get(fx.students.dev!)).toBe(18)
  })

  it('ranks by correct total, then points, then mean rank', async () => {
    const view = await standings('read')
    const rows = view.rows as Array<Record<string, unknown>>

    // Bilal and Chandni tie on BOTH cum_correct (21) and cum_points (2100), so
    // the third tiebreak decides. Mean section rank: Chandni was 1st in every
    // one of her section's three deliveries (1.00); Bilal was 1st once and 2nd
    // twice (1.67). Lower wins, so Chandni places above Bilal.
    expect(rows.map((r) => r.displayName)).toEqual(['Asha', 'Chandni', 'Bilal', 'Dev'])
    expect(rows[1]!.cumCorrect).toBe(21)
    expect(rows[2]!.cumCorrect).toBe(21)
    expect(rows[1]!.cumPoints).toBe(rows[2]!.cumPoints)
    expect(Number(rows[1]!.meanRank)).toBeLessThan(Number(rows[2]!.meanRank))
  })
})

describe('35. drop-lowest applies at every level', () => {
  it('recomputes all four levels over retained slots only', async () => {
    await admin.from('course_settings').update({ drop_lowest_n: 1 }).eq('course_id', fx.courseId)
    const result = await standings('recompute')
    expect(result.ok).toBe(true)

    const { data } = await admin
      .from('course_standings')
      .select('student_id, cum_correct, cum_points, quizzes_dropped, dropped_quiz_ids, standing')
      .eq('course_id', fx.courseId)

    const byStudent = new Map(
      (data ?? []).map((r) => [r.student_id as string, r as Record<string, unknown>]),
    )

    // asha drops her 4 -> 18; bilal drops his 4 -> 17; chandni 14; dev 12.
    expect(byStudent.get(fx.students.asha!)!.cum_correct).toBe(18)
    expect(byStudent.get(fx.students.bilal!)!.cum_correct).toBe(17)
    expect(byStudent.get(fx.students.chandni!)!.cum_correct).toBe(14)
    expect(byStudent.get(fx.students.dev!)!.cum_correct).toBe(12)

    // The dropped quiz must not influence points either — the single easiest
    // bug to ship here.
    expect(byStudent.get(fx.students.asha!)!.cum_points).toBe(1800)
    expect(byStudent.get(fx.students.bilal!)!.cum_points).toBe(1700)

    for (const row of data ?? []) {
      expect(row.quizzes_dropped).toBe(1)
      expect((row.dropped_quiz_ids as string[]).length).toBe(1)
    }

    await admin.from('course_settings').update({ drop_lowest_n: 0 }).eq('course_id', fx.courseId)
    await standings('recompute')
  })
})

describe('6.5. the cutoff view', () => {
  it('flags near-boundary students and reports where the shadow rank disagrees', async () => {
    const view = await standings('read')
    const rows = view.rows as Array<Record<string, unknown>>

    expect(view.cutoffTopN).toBe(2)

    // Accuracy-only ranking looks at correct answers alone, so Bilal and
    // Chandni tie there (both 21) even though the primary ranking separates
    // them on mean rank.
    const bilal = rows.find((r) => r.displayName === 'Bilal')!
    const chandni = rows.find((r) => r.displayName === 'Chandni')!
    expect(bilal.accuracyOnlyRank).toBe(chandni.accuracyOnlyRank)
    expect(bilal.standing).not.toBe(chandni.standing)

    // BILAL is the affected student, and this is exactly the situation §6.5
    // exists for: on raw accuracy he ties for 2nd and would be inside a top-2
    // cutoff, but the mean-rank tiebreak puts him 3rd. Award the boundary
    // without seeing this and he has a real grievance.
    expect(bilal.standing).toBe(3)
    expect(bilal.accuracyOnlyRank).toBe(2)
    expect(bilal.shadowDisagrees).toBe(true)
    expect(bilal.cutoffFlag).toBe('near_below')

    // Chandni is inside the cutoff under both rankings, so nothing is contested
    // about her.
    expect(chandni.shadowDisagrees).toBe(false)
  })
})

describe('7.4. visibility modes', () => {
  it('shows a student nothing under on_publish until a snapshot exists', async () => {
    await admin
      .from('course_settings')
      .update({ standings_visibility: 'on_publish', standings_published_at: null })
      .eq('course_id', fx.courseId)

    const board = await fx.studentClient.rpc('get_standings_board', { p_course_id: fx.courseId })
    expect(board.data.ok).toBe(true)
    expect(board.data.visible).toBe(false)
  })

  it('publishing writes an immutable snapshot the student then sees', async () => {
    const published = await standings('publish')
    expect(published.ok, JSON.stringify(published)).toBe(true)
    expect(published.students).toBe(4)

    const board = await fx.studentClient.rpc('get_standings_board', { p_course_id: fx.courseId })
    expect(board.data.visible).toBe(true)
    // Top 10 by name only — never the full ranked list (§8.4).
    expect((board.data.top as unknown[]).length).toBe(4)

    const history = await fx.studentClient.rpc('my_course_history', { p_course_id: fx.courseId })
    expect(history.data.ok).toBe(true)
    expect(history.data.standingsVisible).toBe(true)
    expect(history.data.snapshot).not.toBeNull()
  })

  it('a later void does not alter the snapshot students already saw', async () => {
    const before = await admin
      .from('standings_snapshots')
      .select('id, payload')
      .eq('course_id', fx.courseId)
      .order('published_at', { ascending: false })
      .limit(1)
      .single()

    // Void a whole quiz's worth of questions in one delivery and recompute.
    await admin
      .from('session_questions')
      .update({ voided_at: new Date().toISOString(), void_reason: 'test' })
      .eq('session_id', fx.sessionIds[fx.quizIds[0]!]!.A)
    await standings('recompute')

    const after = await admin
      .from('standings_snapshots')
      .select('id, payload')
      .eq('course_id', fx.courseId)
      .order('published_at', { ascending: false })
      .limit(1)
      .single()

    // Same snapshot, same content: publishing wrote a copy, not a flag (§7.4).
    expect(after.data!.id).toBe(before.data!.id)
    expect(JSON.stringify(after.data!.payload)).toBe(JSON.stringify(before.data!.payload))

    // Undo so the deletion test below starts from known numbers.
    await admin
      .from('session_questions')
      .update({ voided_at: null, void_reason: null })
      .eq('session_id', fx.sessionIds[fx.quizIds[0]!]!.A)
    await standings('recompute')
  })

  it('students see their dropped quizzes and why (§8.5)', async () => {
    await admin.from('course_settings').update({ drop_lowest_n: 1 }).eq('course_id', fx.courseId)
    await standings('recompute')

    const history = await fx.studentClient.rpc('my_course_history', { p_course_id: fx.courseId })
    expect(history.data.ok).toBe(true)
    expect(history.data.dropLowestN).toBe(1)
    expect(history.data.standing.quizzesDropped).toBe(1)
    // The per-quiz rows say which one was dropped, so the student can check
    // their own total rather than having to ask.
    const dropped = (history.data.quizzes as Array<Record<string, unknown>>).filter((q) => q.dropped)
    expect(dropped.length).toBe(1)

    await admin.from('course_settings').update({ drop_lowest_n: 0 }).eq('course_id', fx.courseId)
    await standings('recompute')
  })
})

describe('scale: identifier lists must not travel in a URL', () => {
  it('recomputes a course with a large roster', async () => {
    // Regression for a bug the four-student fixture above could never catch.
    // loadStandingsInputs read section history with .in('roster_id', [...]) and
    // writeStandings deleted stale rows with .not('student_id','in','(...)').
    // At 400 students that is ~15 KB of query string and PostgREST answers
    // 414 URI Too Long; at 60 it works fine, which is why a pilot-sized test
    // would have missed it. Found by the Phase 5 load test.
    //
    // 300 rows is enough to exceed the URL limit while staying quick to seed.
    const extra = Array.from({ length: 300 }, (_, i) => ({
      course_id: fx.courseId,
      section_id: fx.sectionA,
      student_name: `Bulk ${i}`,
      email: `stbulk${i}.${Date.now().toString().slice(-6)}@${DOMAIN}`,
      display_name: `Bulk ${i}`,
      added_via: 'csv' as const,
    }))
    for (let i = 0; i < extra.length; i += 150) {
      await one(admin.from('roster').insert(extra.slice(i, i + 150)).select('id'), 'bulk roster')
    }

    const result = await standings('recompute')
    expect(result.ok, JSON.stringify(result)).toBe(true)
    // The original four plus the bulk rows.
    expect(result.students).toBe(304)

    // And a read of the same size must work too, since the standings screen
    // goes through the same loader.
    const view = await standings('read')
    expect(view.ok, JSON.stringify(view)).toBe(true)
    expect((view.rows as unknown[]).length).toBe(304)

    // Clean up so the deletion tests below start from the known four.
    await admin.from('roster').delete().eq('course_id', fx.courseId).like('student_name', 'Bulk %')
    await standings('recompute')
  }, 60_000)
})

describe('46. deleting a quiz recomputes standings and reports the impact', () => {
  it('previews how many students shift and how many cross the cutoff', async () => {
    const preview = await deleteEntity({
      action: 'preview',
      target: 'quiz',
      id: fx.quizIds[1]!,
    })
    expect(preview.ok, JSON.stringify(preview)).toBe(true)

    // Removing Quiz 2 changes the totals: asha 18, bilal 12, chandni 14, dev 12.
    // Bilal falls from 2nd to below Chandni, so at least two students move.
    expect(preview.studentsShifted as number).toBeGreaterThan(0)
    expect(preview.cutoffTopN).toBe(2)
    expect(typeof preview.studentsCrossingCutoff).toBe('number')
    expect(preview.eligibleQuizzesAfter).toBe(2)

    // The preview must not have written anything.
    const stillThree = await admin
      .from('course_standings')
      .select('quizzes_eligible')
      .eq('course_id', fx.courseId)
      .limit(1)
      .single()
    expect(stillThree.data!.quizzes_eligible).toBe(3)
  })

  it('deletes, recomputes, and matches what the preview said', async () => {
    const preview = await deleteEntity({
      action: 'preview',
      target: 'quiz',
      id: fx.quizIds[1]!,
    })

    const before = new Map(
      (
        await admin
          .from('course_standings')
          .select('student_id, standing')
          .eq('course_id', fx.courseId)
      ).data!.map((r) => [r.student_id as string, r.standing as number]),
    )

    const deleted = await deleteEntity({
      action: 'delete',
      target: 'quiz',
      id: fx.quizIds[1]!,
      reason: 'Question set was leaked',
    })
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true)
    expect(deleted.recomputedStudents).toBe(4)
    expect(deleted.recoverableUntil).toBeTruthy()

    const after = await admin
      .from('course_standings')
      .select('student_id, standing, quizzes_eligible')
      .eq('course_id', fx.courseId)

    // The quiz is out of the slot set for everyone.
    for (const row of after.data ?? []) expect(row.quizzes_eligible).toBe(2)

    // And the actual number of movements equals what the preview promised —
    // the preview and the delete share one code path precisely so this holds.
    let actuallyShifted = 0
    for (const row of after.data ?? []) {
      if (before.get(row.student_id as string) !== row.standing) actuallyShifted += 1
    }
    expect(actuallyShifted).toBe(preview.studentsShifted)
  })

  it('requires a reason and is a soft delete', async () => {
    const noReason = await deleteEntity({ action: 'delete', target: 'quiz', id: fx.quizIds[2]! })
    expect(noReason.ok).toBe(false)
    expect(noReason.error).toBe('ERR_REASON_REQUIRED')

    // The deleted quiz row still exists, with its reason recorded (§10).
    const { data } = await admin
      .from('quizzes')
      .select('deleted_at, delete_reason, deleted_by')
      .eq('id', fx.quizIds[1]!)
      .single()
    expect(data!.deleted_at).not.toBeNull()
    expect(data!.delete_reason).toBe('Question set was leaked')
    expect(data!.deleted_by).not.toBeNull()
  })

  it('restores and recomputes back', async () => {
    const restored = await deleteEntity({ action: 'restore', target: 'quiz', id: fx.quizIds[1]! })
    expect(restored.ok, JSON.stringify(restored)).toBe(true)

    const { data } = await admin
      .from('course_standings')
      .select('quizzes_eligible')
      .eq('course_id', fx.courseId)
      .limit(1)
      .single()
    expect(data!.quizzes_eligible).toBe(3)
  })

  it('a course delete needs the course code typed back', async () => {
    const wrong = await deleteEntity({
      action: 'delete',
      target: 'course',
      id: fx.courseId,
      reason: 'end of semester',
      typedConfirmation: 'nope',
    })
    expect(wrong.ok).toBe(false)
    expect(wrong.error).toBe('ERR_CONFIRMATION_MISMATCH')
  })
})
