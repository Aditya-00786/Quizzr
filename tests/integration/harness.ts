/**
 * RLS acceptance harness (PRD §15, security tests 1–12 and identity tests
 * 17–20).
 *
 * These assertions CANNOT be made from the SQL editor: the postgres role
 * bypasses RLS, so every check would report a false pass. The only honest way
 * to verify §3.7 is to hold a real student JWT and go through the API — which is
 * what this does.
 *
 * It seeds a disposable course, mints one auth user per persona, runs the
 * checks, and deletes everything it created. It never touches existing data:
 * every row it writes hangs off one course row, and every user it creates uses
 * the RLS_PREFIX below.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { SessionQuestionSnapshot } from '../../src/core/types.ts'

const RLS_PREFIX = 'quizzr-rls-harness'
const DOMAIN = 'goa.bits-pilani.ac.in'
export const PASSWORD = `${RLS_PREFIX}-${'x'.repeat(16)}!A9`

function required(...names: string[]): string {
  for (const name of names) {
    const value = process.env[name]
    if (value && value.length > 0) return value
  }
  throw new Error(
    `Missing env var. Set one of: ${names.join(', ')} in .env — see .env.example.`,
  )
}

export const SUPABASE_URL = () => required('SUPABASE_URL', 'VITE_SUPABASE_URL')
export const ANON_KEY = () => required('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY')
const SERVICE_KEY = () => required('SUPABASE_SERVICE_ROLE_KEY')

/** Service-role client. Bypasses RLS — used ONLY to seed, inspect and tear down. */
export function adminClient(): SupabaseClient {
  return createClient(SUPABASE_URL(), SERVICE_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** An anonymous client with no identity, for the pre-auth checks. */
export function anonClient(): SupabaseClient {
  return createClient(SUPABASE_URL(), ANON_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

export interface Persona {
  label: string
  email: string
  userId: string
  client: SupabaseClient
}

export interface Fixture {
  courseId: string
  sectionAId: string
  sectionBId: string
  studentARosterId: string
  studentBRosterId: string
  quizId: string
  sessionAId: string
  sessionBId: string
  joinCodeA: string
  joinCodeB: string
  questionIds: [string, string, string]
  /** The correct option for each question, as seeded. */
  correctOptionIds: [string, string, string]
  /** A wrong option for question 1, for the replay test. */
  wrongOptionIdQ1: string
  personas: {
    studentA: Persona
    studentB: Persona
    unrostered: Persona
    outsider: Persona
    ta: Persona
    coInstructor: Persona
    owner: Persona
  }
}

function code(n: number): string {
  // Deliberately inside the join-code alphabet (no confusable characters).
  return `RLS${String(n).padStart(3, '0')}`.replace(/0/g, 'Q').slice(0, 6)
}

async function createPersona(
  admin: SupabaseClient,
  label: string,
  email: string,
  fullName: string,
): Promise<Persona> {
  // Remove a leftover from an interrupted run before creating.
  await deleteUserByEmail(admin, email)

  const created = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  })
  if (created.error) throw new Error(`createUser(${email}): ${created.error.message}`)

  const client = createClient(SUPABASE_URL(), ANON_KEY(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const signedIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
  if (signedIn.error) throw new Error(`signIn(${email}): ${signedIn.error.message}`)

  return { label, email, userId: created.data.user!.id, client }
}

async function deleteUserByEmail(admin: SupabaseClient, email: string): Promise<void> {
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
  const existing = data?.users.find((u) => u.email?.toLowerCase() === email.toLowerCase())
  if (existing) await admin.auth.admin.deleteUser(existing.id)
}

export async function seed(): Promise<Fixture> {
  const admin = adminClient()
  await teardownStaleData(admin)

  const stamp = Date.now().toString().slice(-6)
  const emails = {
    studentA: `rlsa.${stamp}@${DOMAIN}`,
    studentB: `rlsb.${stamp}@${DOMAIN}`,
    unrostered: `rlsu.${stamp}@${DOMAIN}`,
    // Wrong domain on purpose: this account must get the domain error and NO
    // request path (test 8).
    outsider: `${RLS_PREFIX}.outsider.${stamp}@example.com`,
    ta: `rlsta.${stamp}@${DOMAIN}`,
    coInstructor: `rlsco.${stamp}@${DOMAIN}`,
    owner: `rlsown.${stamp}@${DOMAIN}`,
  }

  // ---- course, settings, sections
  const course = await admin
    .from('courses')
    .insert({ course_code: `${RLS_PREFIX}-${stamp}`, course_name: 'RLS harness course' })
    .select('id')
    .single()
  if (course.error) throw new Error(`seed courses: ${course.error.message}`)
  const courseId = course.data.id as string

  await admin.from('course_settings').insert({ course_id: courseId })

  const sections = await admin
    .from('sections')
    .insert([
      { course_id: courseId, name: 'Section A' },
      { course_id: courseId, name: 'Section B' },
    ])
    .select('id, name')
  if (sections.error) throw new Error(`seed sections: ${sections.error.message}`)
  const sectionAId = sections.data.find((s) => s.name === 'Section A')!.id as string
  const sectionBId = sections.data.find((s) => s.name === 'Section B')!.id as string

  // ---- staff. Must not collide with any roster email, or §3.2's constraint
  // trigger will (correctly) reject the insert.
  const members = await admin.from('course_members').insert([
    { course_id: courseId, email: emails.owner, role: 'owner' },
    { course_id: courseId, email: emails.coInstructor, role: 'co_instructor' },
    { course_id: courseId, email: emails.ta, role: 'ta' },
  ])
  if (members.error) throw new Error(`seed course_members: ${members.error.message}`)

  // ---- roster
  const roster = await admin
    .from('roster')
    .insert([
      {
        course_id: courseId,
        section_id: sectionAId,
        student_name: 'Student A',
        bits_id: '2023H1230001G',
        email: emails.studentA,
        display_name: 'Student A.',
        added_via: 'csv',
      },
      {
        course_id: courseId,
        section_id: sectionBId,
        student_name: 'Student B',
        bits_id: '2023H1230002G',
        email: emails.studentB,
        display_name: 'Student B.',
        added_via: 'csv',
      },
    ])
    .select('id, email')
  if (roster.error) throw new Error(`seed roster: ${roster.error.message}`)
  const studentARosterId = roster.data.find((r) => r.email === emails.studentA)!.id as string
  const studentBRosterId = roster.data.find((r) => r.email === emails.studentB)!.id as string

  // ---- bank, version, three questions
  const bank = await admin
    .from('question_banks')
    .insert({ course_id: courseId, title: 'RLS harness bank' })
    .select('id')
    .single()
  if (bank.error) throw new Error(`seed bank: ${bank.error.message}`)

  const version = await admin
    .from('bank_versions')
    .insert({ bank_id: bank.data.id, version_no: 0 })
    .select('id')
    .single()
  if (version.error) throw new Error(`seed bank_version: ${version.error.message}`)

  const questions = await admin
    .from('questions')
    .insert([
      { bank_version_id: version.data.id, order_index: 0, text_md: 'Q1: 1 + 1 = ?' },
      { bank_version_id: version.data.id, order_index: 1, text_md: 'Q2: 2 + 2 = ?' },
      { bank_version_id: version.data.id, order_index: 2, text_md: 'Q3: 3 + 3 = ?' },
    ])
    .select('id, order_index, text_md')
  if (questions.error) throw new Error(`seed questions: ${questions.error.message}`)
  const ordered = [...questions.data].sort((a, b) => a.order_index - b.order_index)
  const questionIds = ordered.map((q) => q.id as string) as [string, string, string]

  const correctOptionIds: string[] = []
  const snapshots: SessionQuestionSnapshot[] = []
  let wrongOptionIdQ1 = ''
  for (const [i, questionId] of questionIds.entries()) {
    const options = await admin
      .from('question_options')
      .insert([
        { question_id: questionId, order_index: 0, text_md: 'right', is_correct: true },
        { question_id: questionId, order_index: 1, text_md: 'wrong', is_correct: false },
        { question_id: questionId, order_index: 2, text_md: 'also wrong', is_correct: false },
      ])
      .select('id, order_index, text_md')
    if (options.error) throw new Error(`seed options: ${options.error.message}`)
    correctOptionIds.push(options.data.find((o) => o.order_index === 0)!.id as string)
    if (i === 0) wrongOptionIdQ1 = options.data.find((o) => o.order_index === 1)!.id as string

    // The delivery snapshot, built exactly as advance_session will build it —
    // and carrying no correctness marker of any kind.
    snapshots.push({
      textMd: ordered[i]!.text_md ?? `Q${i + 1}`,
      timeLimitMs: 45_000,
      basePoints: 1000,
      options: [...options.data]
        .sort((a, b) => a.order_index - b.order_index)
        .map((o) => ({
          optionId: o.id as string,
          orderIndex: o.order_index as number,
          textMd: o.text_md as string,
        })),
    })
  }

  // Publish so the version is immutable, as a real delivery would be.
  await admin
    .from('bank_versions')
    .update({ is_published: true, published_at: new Date().toISOString() })
    .eq('id', version.data.id)

  // ---- quiz and one session per section
  const quiz = await admin
    .from('quizzes')
    .insert({
      course_id: courseId,
      title: 'RLS harness quiz',
      bank_version_id: version.data.id,
      scheduled_for: new Date().toISOString(),
      state: 'in_progress',
      // The harness writes its own session_questions below rather than going
      // through create_session, so this is the count it delivers, not a draw.
      question_count: 3,
    })
    .select('id')
    .single()
  if (quiz.error) throw new Error(`seed quiz: ${quiz.error.message}`)

  const joinCodeA = code(1)
  const joinCodeB = code(2)
  const now = Date.now()

  const sessionRows = await admin
    .from('sessions')
    .insert([
      {
        quiz_id: quiz.data.id,
        section_id: sectionAId,
        join_code: joinCodeA,
        state: 'QUESTION_ACTIVE',
        current_question_id: questionIds[0],
        current_index: 0,
        question_started_at: new Date(now - 5_000).toISOString(),
        deadline_at: new Date(now + 120_000).toISOString(),
        started_at: new Date(now - 10_000).toISOString(),
      },
      {
        quiz_id: quiz.data.id,
        section_id: sectionBId,
        join_code: joinCodeB,
        state: 'LOBBY',
      },
    ])
    .select('id, section_id')
  if (sessionRows.error) throw new Error(`seed sessions: ${sessionRows.error.message}`)
  const sessionAId = sessionRows.data.find((s) => s.section_id === sectionAId)!.id as string
  const sessionBId = sessionRows.data.find((s) => s.section_id === sectionBId)!.id as string

  // Per-session question rows with frozen snapshots. get_active_question reads
  // these, not the bank, so without them the live question serves nothing.
  const sessionQuestions = [sessionAId, sessionBId].flatMap((sessionId) =>
    questionIds.map((questionId, i) => ({
      session_id: sessionId,
      question_id: questionId,
      order_index: i,
      snapshot: snapshots[i]!,
      started_at: sessionId === sessionAId && i === 0 ? new Date(now - 5_000).toISOString() : null,
    })),
  )
  const sq = await admin.from('session_questions').insert(sessionQuestions)
  if (sq.error) throw new Error(`seed session_questions: ${sq.error.message}`)

  // Seed one answer FOR STUDENT B, so student A has a foreign row to fail to
  // read (test 3) without needing B to be online.
  await admin.from('session_participants').insert({
    session_id: sessionBId,
    student_id: studentBRosterId,
    display_name: 'Student B.',
  })

  // Course creation is platform-level and allowlisted (it is not derivable from
  // course_members, which is per-course). The owner persona is the one that
  // tests the legitimate path, so it goes on the list; every other persona
  // deliberately stays off it.
  const granted = await admin.rpc('grant_course_creation', {
    p_email: emails.owner,
    p_note: 'rls harness',
  })
  if (granted.error) throw new Error(`grant_course_creation: ${granted.error.message}`)

  const personas = {
    studentA: await createPersona(admin, 'studentA', emails.studentA, 'Student A'),
    studentB: await createPersona(admin, 'studentB', emails.studentB, 'Student B'),
    unrostered: await createPersona(admin, 'unrostered', emails.unrostered, 'Student A'),
    outsider: await createPersona(admin, 'outsider', emails.outsider, 'Outside Person'),
    ta: await createPersona(admin, 'ta', emails.ta, 'Teaching Assistant'),
    coInstructor: await createPersona(admin, 'coInstructor', emails.coInstructor, 'Co Instructor'),
    owner: await createPersona(admin, 'owner', emails.owner, 'Course Owner'),
  }

  return {
    courseId,
    sectionAId,
    sectionBId,
    studentARosterId,
    studentBRosterId,
    quizId: quiz.data.id as string,
    sessionAId,
    sessionBId,
    joinCodeA,
    joinCodeB,
    questionIds,
    correctOptionIds: correctOptionIds as [string, string, string],
    wrongOptionIdQ1,
    personas,
  }
}

export async function teardown(fixture: Fixture): Promise<void> {
  const admin = adminClient()

  // Deleting the course cascades to sections, roster, banks, quizzes, sessions
  // and answers. This is asserted rather than fired and forgotten: it failed
  // silently for several runs on a foreign key that blocked the cascade, and an
  // unnoticed teardown failure leaves rows in a live project.
  const deleted = await admin.from('courses').delete().eq('id', fixture.courseId)
  if (deleted.error) {
    throw new Error(
      `teardown failed to delete course ${fixture.courseId}: ${deleted.error.message}`,
    )
  }

  const remaining = await admin
    .from('courses')
    .select('id', { count: 'exact', head: true })
    .eq('id', fixture.courseId)
  if ((remaining.count ?? 0) > 0) {
    throw new Error(`teardown left course ${fixture.courseId} in place`)
  }

  const revoked = await admin.rpc('revoke_course_creation', {
    p_email: fixture.personas.owner.email,
  })
  if (revoked.error) {
    throw new Error(`teardown failed to revoke course creation: ${revoked.error.message}`)
  }

  for (const persona of Object.values(fixture.personas)) {
    const removed = await admin.auth.admin.deleteUser(persona.userId)
    if (removed.error) {
      throw new Error(`teardown failed to delete user ${persona.email}: ${removed.error.message}`)
    }
  }
}

/**
 * Clears anything an interrupted earlier run left behind.
 *
 * The email pattern is deliberately narrow. This runs against a live project
 * with a service-role key, so a loose prefix match here could delete a real
 * account — only addresses this harness could have generated are eligible.
 */
const HARNESS_EMAIL = /^rls(a|b|u|ta|co|own)\.\d{6,}@goa\.bits-pilani\.ac\.in$/

export async function teardownStaleData(admin: SupabaseClient): Promise<void> {
  await admin.from('courses').delete().like('course_code', `${RLS_PREFIX}%`)

  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
  for (const user of data?.users ?? []) {
    const email = (user.email ?? '').toLowerCase()
    if (HARNESS_EMAIL.test(email) || email.includes(RLS_PREFIX)) {
      await admin.auth.admin.deleteUser(user.id)
    }
  }
}

/**
 * Server clock offset and round-trip time, by the §4.4 method: median of three
 * samples, discarding the slowest RTT.
 *
 * The harness needs this for the same reason a phone does. Any test that places
 * a deadline relative to "now" is otherwise measuring the network: setting
 * deadline_at from the local clock and then submitting means the server sees the
 * submission later than intended by one round trip, which silently eats the
 * grace window and fails a correct implementation.
 */
export async function measureServerClock(
  client: SupabaseClient,
): Promise<{ offsetMs: number; rttMs: number }> {
  const samples: Array<{ offsetMs: number; rttMs: number }> = []

  for (let i = 0; i < 3; i++) {
    const before = Date.now()
    const { data, error } = await client.rpc('get_server_time')
    const after = Date.now()
    if (error) throw new Error(`get_server_time: ${error.message}`)

    const rttMs = after - before
    // Assume symmetric latency: the server's clock at `before + rtt/2`.
    const serverNow = Date.parse(data as string)
    samples.push({ offsetMs: serverNow - (before + rttMs / 2), rttMs })
  }

  samples.sort((a, b) => a.rttMs - b.rttMs)
  const kept = samples.slice(0, 2) // discard the slowest
  return {
    offsetMs: Math.round(kept.reduce((s, x) => s + x.offsetMs, 0) / kept.length),
    rttMs: Math.round(kept.reduce((s, x) => s + x.rttMs, 0) / kept.length),
  }
}

/**
 * An ISO timestamp that the SERVER will read as `latenessMs` in the past by the
 * time a follow-up call reaches it. Compensates for the clock offset and for the
 * round trip the follow-up call will spend in flight.
 */
export function deadlineLateBy(
  latenessMs: number,
  clock: { offsetMs: number; rttMs: number },
): string {
  return new Date(Date.now() + clock.offsetMs + clock.rttMs - latenessMs).toISOString()
}

/**
 * "Denied or empty" — §3.7's acceptance criterion. Postgres may reject the
 * statement outright or return zero rows depending on whether a policy exists
 * at all, and both outcomes satisfy the requirement, so the harness treats them
 * as equivalent and reports which one happened.
 */
export function deniedOrEmpty(result: {
  data: unknown[] | null
  error: { message: string } | null
}): { ok: boolean; how: string } {
  if (result.error) return { ok: true, how: `denied: ${result.error.message}` }
  const rows = result.data ?? []
  return { ok: rows.length === 0, how: `${rows.length} rows` }
}
