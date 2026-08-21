/**
 * §13: "recompute_standings, 12 quizzes × 4 sections × 300 students ≤ 5 s".
 *
 * The load test measures one session with 400 students. This measures the other
 * axis — a whole semester — because loadStandingsInputs reads the roster, the
 * section history, every quiz with its deliveries, every session's void state
 * and every participant row, then core/ assembles 300 × 12 quiz slots and ranks
 * them. That is a different shape of work from a single question closing, and
 * the PRD gives it its own budget.
 *
 * Results are written directly rather than played through the live path: the
 * point is the standings computation, and 43,200 real submissions would measure
 * submit_answer again.
 *
 * Usage: node scripts/standings-scale.mjs [--quizzes 12] [--sections 4] [--students 300]
 */

import { createClient } from '@supabase/supabase-js'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : Number(args[i + 1])
}

const QUIZZES = flag('quizzes', 12)
const SECTIONS = flag('sections', 4)
const STUDENTS = flag('students', 300)
const PREFIX = 'quizzr-scale'
const DOMAIN = 'goa.bits-pilani.ac.in'

const URL_BASE = 'http://127.0.0.1:54321'
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const admin = createClient(URL_BASE, SERVICE, { auth: { persistSession: false } })
const OWNER = `${PREFIX}.owner@${DOMAIN}`
const PASSWORD = `${PREFIX}-${'y'.repeat(16)}!A9`

async function one(p, label) {
  const r = await p
  if (r.error) throw new Error(`${label}: ${r.error.message}`)
  return r.data
}

async function cleanup() {
  await admin.from('courses').delete().like('course_code', `${PREFIX}%`)
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
  for (const u of data?.users ?? []) {
    if ((u.email ?? '').startsWith(PREFIX)) await admin.auth.admin.deleteUser(u.id)
  }
}

async function insertChunked(table, rows, size = 200) {
  for (let i = 0; i < rows.length; i += size) {
    await one(admin.from(table).insert(rows.slice(i, i + size)).select('*', { head: true, count: 'exact' }), table)
  }
}

async function main() {
  console.log(`Seeding ${QUIZZES} quizzes x ${SECTIONS} sections x ${STUDENTS} students…`)
  await cleanup()
  const seedStart = performance.now()

  await admin.auth.admin.createUser({ email: OWNER, password: PASSWORD, email_confirm: true })

  const course = await one(
    admin
      .from('courses')
      .insert({ course_code: `${PREFIX}-${Date.now().toString().slice(-6)}`, course_name: 'Scale' })
      .select('id')
      .single(),
    'course',
  )
  await one(admin.from('course_settings').insert({ course_id: course.id, drop_lowest_n: 2, cutoff_top_n: 30 }).select('course_id').single(), 'settings')
  await one(admin.from('course_members').insert({ course_id: course.id, email: OWNER, role: 'owner' }).select('id').single(), 'member')

  const sections = await one(
    admin
      .from('sections')
      .insert(Array.from({ length: SECTIONS }, (_, i) => ({ course_id: course.id, name: `L${i + 1}` })))
      .select('id, name'),
    'sections',
  )

  // Students spread evenly across sections.
  const rosterRows = Array.from({ length: STUDENTS }, (_, i) => ({
    course_id: course.id,
    section_id: sections[i % SECTIONS].id,
    student_name: `Student ${i}`,
    email: `${PREFIX}.s${i}@${DOMAIN}`,
    display_name: `Student ${i}`,
    added_via: 'csv',
  }))
  await insertChunked('roster', rosterRows)
  const roster = await one(admin.from('roster').select('id, section_id').eq('course_id', course.id), 'roster read')

  const bank = await one(admin.from('question_banks').insert({ course_id: course.id, title: 'Scale' }).select('id').single(), 'bank')
  const version = await one(admin.from('bank_versions').insert({ bank_id: bank.id, version_no: 0 }).select('id').single(), 'version')

  const QUESTIONS_PER_QUIZ = 12
  const questionIds = []
  for (let i = 0; i < QUESTIONS_PER_QUIZ; i++) {
    const q = await one(
      admin.from('questions').insert({ bank_version_id: version.id, order_index: i, text_md: `Q${i}` }).select('id').single(),
      'question',
    )
    await one(
      admin
        .from('question_options')
        .insert([
          { question_id: q.id, order_index: 0, text_md: 'a', is_correct: true },
          { question_id: q.id, order_index: 1, text_md: 'b', is_correct: false },
        ])
        .select('id'),
      'options',
    )
    questionIds.push(q.id)
  }
  await one(
    admin.from('bank_versions').update({ is_published: true, published_at: new Date().toISOString() }).eq('id', version.id).select('id').single(),
    'publish',
  )

  const sessionQuestionRows = []
  const participantRows = []

  for (let qi = 0; qi < QUIZZES; qi++) {
    const when = new Date(Date.UTC(2026, 0, 5 + qi * 7, 9, 0, 0)).toISOString()
    const quiz = await one(
      admin
        .from('quizzes')
        .insert({ course_id: course.id, title: `Quiz ${qi + 1}`, bank_version_id: version.id, scheduled_for: when, state: 'complete' })
        .select('id')
        .single(),
      'quiz',
    )

    for (const [si, section] of sections.entries()) {
      const session = await one(
        admin
          .from('sessions')
          .insert({
            quiz_id: quiz.id,
            section_id: section.id,
            join_code: `S${qi.toString(36)}${si.toString(36)}ZZZ`.slice(0, 6).toUpperCase(),
            state: 'ENDED',
            started_at: when,
            ended_at: when,
          })
          .select('id')
          .single(),
        'session',
      )

      for (const [i, qid] of questionIds.entries()) {
        sessionQuestionRows.push({
          session_id: session.id,
          question_id: qid,
          order_index: i,
          started_at: when,
          closed_at: when,
          snapshot: { textMd: `Q${i}`, timeLimitMs: 30000, basePoints: 1000, options: [] },
        })
      }

      const inSection = roster.filter((r) => r.section_id === section.id)
      for (const [rank, student] of inSection.entries()) {
        // Deterministic but varied, so drop-lowest and the tiebreaks have real
        // work to do rather than ranking identical rows.
        const correct = ((qi * 7 + rank * 3) % (QUESTIONS_PER_QUIZ + 1))
        participantRows.push({
          session_id: session.id,
          student_id: student.id,
          display_name: `Student`,
          correct_count: correct,
          total_points: correct * 87,
          total_time_ms: correct * 913,
          session_rank: rank + 1,
        })
      }
    }
  }

  await insertChunked('session_questions', sessionQuestionRows, 500)
  await insertChunked('session_participants', participantRows, 500)

  console.log(
    `seeded in ${Math.round(performance.now() - seedStart)}ms  ` +
      `(${sessionQuestionRows.length} session_questions, ${participantRows.length} participant rows)`,
  )

  const owner = createClient(URL_BASE, ANON, { auth: { persistSession: false } })
  const signedIn = await owner.auth.signInWithPassword({ email: OWNER, password: PASSWORD })
  if (signedIn.error) throw new Error(`owner sign-in: ${signedIn.error.message}`)

  // Three runs: the first pays for cold caches, and reporting only that would
  // overstate the steady-state cost an instructor actually waits for.
  const timings = []
  let last = null
  for (let run = 0; run < 3; run++) {
    const started = performance.now()
    const result = await owner.functions.invoke('recompute_standings', {
      body: { action: 'recompute', courseId: course.id },
    })
    const ms = Math.round(performance.now() - started)
    if (result.error) {
      let detail = result.error.message
      try {
        detail = await result.error.context.text()
      } catch {
        /* keep the transport message */
      }
      throw new Error(`recompute failed: ${detail}`)
    }
    timings.push(ms)
    last = result.data
    console.log(`  run ${run + 1}: ${ms}ms  (${last.students} students, ${last.eligibleQuizzes} quizzes counted)`)
  }

  // A read is what the standings screen actually waits on, so it gets its own
  // number.
  const readStart = performance.now()
  const read = await owner.functions.invoke('recompute_standings', {
    body: { action: 'read', courseId: course.id },
  })
  const readMs = Math.round(performance.now() - readStart)

  const best = Math.min(...timings)
  const worst = Math.max(...timings)

  console.log('\n=== §13: recompute_standings ===')
  console.log(`shape                  ${QUIZZES} quizzes x ${SECTIONS} sections x ${STUDENTS} students`)
  console.log(`slots computed         ${STUDENTS * QUIZZES}`)
  console.log(`recompute best/worst   ${best} / ${worst} ms   (target <= 5000 ms)  ${worst <= 5000 ? 'PASS' : 'FAIL'}`)
  console.log(`read (standings view)  ${readMs} ms${read.error ? '  FAILED' : ''}`)
  console.log(`drop-lowest applied    ${last?.dropWarning ?? 'no warning'}`)

  const spot = await admin
    .from('course_standings')
    .select('cum_correct, quizzes_eligible, quizzes_dropped, standing')
    .eq('course_id', course.id)
    .order('standing')
    .limit(3)
  console.log(`top rows               ${JSON.stringify(spot.data)}`)

  const pass = worst <= 5000 && !read.error
  console.log(`\n§13 recompute target: ${pass ? 'PASS' : 'FAIL'}`)

  await cleanup()
  process.exit(pass ? 0 : 1)
}

main().catch(async (e) => {
  console.error('\nscale test failed:', e.message)
  await cleanup()
  process.exit(1)
})
