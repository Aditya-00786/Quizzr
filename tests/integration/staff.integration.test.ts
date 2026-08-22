/**
 * Staff positive paths — can the people who are supposed to act, act?
 *
 * This file exists because two real bugs shipped past the RLS suite:
 *
 *   1. courses/sections/quizzes had SELECT granted to `authenticated` but no
 *      INSERT, so every staff write was refused before any policy was consulted.
 *   2. the sessions SELECT policy resolved the row by its own id through a
 *      STABLE function, which made INSERT … RETURNING fail even though the
 *      insert itself was legal.
 *
 * Neither could be caught by the other suite: it seeds with the service role,
 * which bypasses privileges and policies entirely, and every assertion in it is
 * about what a student CANNOT do. A permission model needs tests in both
 * directions — "denied" is only half of correct.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adminClient, seed, teardown } from './harness.ts'
import type { Fixture } from './harness.ts'

let fx: Fixture
const admin = adminClient()
const strayCourseIds: string[] = []

beforeAll(async () => {
  fx = await seed()
}, 60_000)

afterAll(async () => {
  for (const id of strayCourseIds) {
    await admin.from('courses').delete().eq('id', id)
  }
  if (fx) await teardown(fx)
}, 60_000)

describe('course creation bootstrap', () => {
  it('an allowlisted account can create a course and becomes its owner', async () => {
    // Not a plain insert: the RLS policy on courses requires manage_course on a
    // course that does not exist yet, so creation has to be an RPC that writes
    // the course, its settings and the owner membership together.
    const { data, error } = await fx.personas.owner.client.rpc('create_course', {
      p_course_code: 'quizzr-rls-harness-created',
      p_course_name: 'Created by the harness',
    })
    expect(error).toBeNull()
    expect(data.ok, JSON.stringify(data)).toBe(true)

    const courseId = data.courseId as string
    strayCourseIds.push(courseId)

    // Owner membership, settings and the audit entry must all exist.
    const members = await admin
      .from('course_members')
      .select('email, role')
      .eq('course_id', courseId)
    expect(members.data).toEqual([{ email: fx.personas.owner.email, role: 'owner' }])

    const settings = await admin
      .from('course_settings')
      .select('course_id')
      .eq('course_id', courseId)
      .maybeSingle()
    expect(settings.data).not.toBeNull()

    // And the creator can see their own course immediately.
    const mine = await fx.personas.owner.client.rpc('my_courses')
    expect((mine.data as Array<{ course_id: string }>).some((c) => c.course_id === courseId)).toBe(
      true,
    )
  })

  it('an off-domain account cannot create a course', async () => {
    const { data } = await fx.personas.outsider.client.rpc('create_course', {
      p_course_code: 'quizzr-rls-harness-outsider',
      p_course_name: 'Should not exist',
    })
    expect(data.ok).toBe(false)
    expect(data.error).toBe('ERR_DOMAIN')
  })

  /**
   * The reported hole: a student signed in at /admin could create a course and
   * become its owner, which carries manage_course. §3.1's role model is entirely
   * course-level and says nothing about who may create the first course, and the
   * domain check alone authorised every campus account.
   *
   * Asserted against the RPC rather than the UI on purpose. The button is
   * hidden now, but the RPC is callable directly with any student's token, so
   * the button was never the control.
   */
  it('a student cannot create a course, even calling the RPC directly', async () => {
    const { data, error } = await fx.personas.studentA.client.rpc('create_course', {
      p_course_code: 'quizzr-rls-harness-student',
      p_course_name: 'Should not exist',
    })
    expect(error).toBeNull()
    expect(data.ok, JSON.stringify(data)).toBe(false)
    expect(data.error).toBe('ERR_NOT_PLATFORM_STAFF')

    // And nothing was written on the way to being refused.
    const created = await admin
      .from('courses')
      .select('id')
      .eq('course_code', 'quizzr-rls-harness-student')
    expect(created.data).toEqual([])
  })

  it('a rostered TA cannot create a course either — the powers are separate', async () => {
    // A TA has real capability inside a course. That must not imply the
    // platform-level power to stand up new ones.
    const { data } = await fx.personas.ta.client.rpc('create_course', {
      p_course_code: 'quizzr-rls-harness-ta',
      p_course_name: 'Should not exist',
    })
    expect(data.ok).toBe(false)
    expect(data.error).toBe('ERR_NOT_PLATFORM_STAFF')
  })

  it('tells each account whether it may create courses, and nothing about others', async () => {
    const asOwner = await fx.personas.owner.client.rpc('may_create_courses')
    expect(asOwner.data).toBe(true)

    for (const persona of [fx.personas.studentA, fx.personas.ta, fx.personas.coInstructor]) {
      const r = await persona.client.rpc('may_create_courses')
      expect(r.data, persona.label).toBe(false)
    }

    // The allowlist itself is not readable through the API — knowing who the
    // staff are is not a student's business, and the yes/no takes no argument
    // so it cannot be used to enumerate.
    const listed = await fx.personas.studentA.client.from('platform_staff').select('email')
    expect(listed.data ?? []).toEqual([])
  })
})

describe('an owner can run the whole setup flow', () => {
  it('creates a section', async () => {
    const { data, error } = await fx.personas.owner.client
      .from('sections')
      .insert({ course_id: fx.courseId, name: 'Section C' })
      .select('id')
      .single()
    expect(error, error?.message).toBeNull()
    expect(data?.id).toBeTruthy()
    await admin.from('sections').delete().eq('id', data!.id)
  })

  it('creates a bank, a version, a question and its options', async () => {
    const bank = await fx.personas.owner.client
      .from('question_banks')
      .insert({ course_id: fx.courseId, title: 'Owner bank' })
      .select('id')
      .single()
    expect(bank.error, bank.error?.message).toBeNull()

    const version = await fx.personas.owner.client
      .from('bank_versions')
      .insert({ bank_id: bank.data!.id, version_no: 0 })
      .select('id')
      .single()
    expect(version.error, version.error?.message).toBeNull()

    const question = await fx.personas.owner.client
      .from('questions')
      .insert({ bank_version_id: version.data!.id, order_index: 0, text_md: 'Owner question?' })
      .select('id')
      .single()
    expect(question.error, question.error?.message).toBeNull()

    const options = await fx.personas.owner.client.from('question_options').insert([
      { question_id: question.data!.id, order_index: 0, text_md: 'yes', is_correct: true },
      { question_id: question.data!.id, order_index: 1, text_md: 'no', is_correct: false },
    ])
    expect(options.error, options.error?.message).toBeNull()

    await admin.from('question_banks').delete().eq('id', bank.data!.id)
  })

  it('creates a quiz and opens a session with INSERT … RETURNING', async () => {
    const quiz = await fx.personas.owner.client
      .from('quizzes')
      .insert({
        course_id: fx.courseId,
        title: 'Owner quiz',
        bank_version_id: await publishedVersionId(),
        question_count: 1,
      })
      .select('id')
      .single()
    expect(quiz.error, quiz.error?.message).toBeNull()

    // The exact shape that failed: the client asks for the row back, so SELECT
    // policies are applied to the newly inserted row in the same statement.
    const session = await fx.personas.owner.client
      .from('sessions')
      .insert({
        quiz_id: quiz.data!.id,
        section_id: fx.sectionAId,
        join_code: 'RLSQZ1',
        state: 'LOBBY',
      })
      .select('id, join_code, state')
      .single()

    expect(session.error, session.error?.message).toBeNull()
    expect(session.data?.join_code).toBe('RLSQZ1')

    // And it must be readable afterwards, which is the same policy path.
    const readBack = await fx.personas.owner.client
      .from('sessions')
      .select('id')
      .eq('id', session.data!.id)
      .maybeSingle()
    expect(readBack.data).not.toBeNull()

    await admin.from('quizzes').delete().eq('id', quiz.data!.id)
  })

  it('reads the roster with its section name embedded', async () => {
    // roster has two foreign keys to sections, so an unqualified embed makes
    // PostgREST answer 300 Multiple Choices. Naming the constraint is what makes
    // this query work at all.
    const { data, error } = await fx.personas.owner.client
      .from('roster')
      .select('email, sections!roster_section_id_course_id_fkey(name)')
      .eq('course_id', fx.courseId)

    expect(error, error?.message).toBeNull()
    expect((data ?? []).length).toBeGreaterThan(0)
  })
})

describe('a TA is allowed exactly what §3.1 says', () => {
  it('can author a bank', async () => {
    const bank = await fx.personas.ta.client
      .from('question_banks')
      .insert({ course_id: fx.courseId, title: 'TA bank' })
      .select('id')
      .single()
    // Authoring without publishing is hollow, so TAs get both (§3.1).
    expect(bank.error, bank.error?.message).toBeNull()
    await admin.from('question_banks').delete().eq('id', bank.data!.id)
  })

  it('can open a session', async () => {
    const quiz = await admin
      .from('quizzes')
      .insert({
        course_id: fx.courseId,
        title: 'TA-run quiz',
        bank_version_id: await publishedVersionId(),
        question_count: 1,
      })
      .select('id')
      .single()

    const session = await fx.personas.ta.client
      .from('sessions')
      .insert({
        quiz_id: quiz.data!.id,
        section_id: fx.sectionAId,
        join_code: 'RLSQZ2',
        state: 'LOBBY',
      })
      .select('id')
      .single()

    // A TA can run any section's session (§3.1, roles are course-level).
    expect(session.error, session.error?.message).toBeNull()
    await admin.from('quizzes').delete().eq('id', quiz.data!.id)
  })

  it('cannot create a section', async () => {
    const { error } = await fx.personas.ta.client
      .from('sections')
      .insert({ course_id: fx.courseId, name: 'TA section' })
      .select('id')
      .single()
    expect(error).not.toBeNull()
  })

  it('cannot create a quiz', async () => {
    const { error } = await fx.personas.ta.client
      .from('quizzes')
      .insert({
        course_id: fx.courseId,
        title: 'TA quiz',
        bank_version_id: await publishedVersionId(),
      })
      .select('id')
      .single()
    expect(error).not.toBeNull()
  })

  it('cannot create a course member', async () => {
    const { error } = await fx.personas.ta.client
      .from('course_members')
      .insert({ course_id: fx.courseId, email: 'promoted@goa.bits-pilani.ac.in', role: 'owner' })
      .select('id')
      .single()
    expect(error).not.toBeNull()
  })
})

describe('capability reporting matches the matrix', () => {
  it('reports an owner’s full capability set', async () => {
    const { data } = await fx.personas.owner.client.rpc('my_capabilities', {
      p_course_id: fx.courseId,
    })
    const caps = new Set(data as string[])
    for (const c of ['manage_members', 'manage_course', 'export_csv', 'delete_entities']) {
      expect(caps.has(c), `owner should hold ${c}`).toBe(true)
    }
  })

  it('reports a TA without roster, export or delete', async () => {
    const { data } = await fx.personas.ta.client.rpc('my_capabilities', {
      p_course_id: fx.courseId,
    })
    const caps = new Set(data as string[])
    expect(caps.has('author_banks')).toBe(true)
    expect(caps.has('run_sessions')).toBe(true)
    for (const c of ['manage_roster', 'approve_access', 'export_csv', 'delete_entities']) {
      expect(caps.has(c), `TA must not hold ${c}`).toBe(false)
    }
  })

  it('reports nothing for a student', async () => {
    const { data } = await fx.personas.studentA.client.rpc('my_capabilities', {
      p_course_id: fx.courseId,
    })
    expect(data).toEqual([])
  })
})

/** The harness publishes its seeded bank version, so a quiz can bind to it. */
async function publishedVersionId(): Promise<string> {
  const { data } = await admin
    .from('bank_versions')
    .select('id, question_banks!inner(course_id)')
    .eq('is_published', true)
    .eq('question_banks.course_id', fx.courseId)
    .limit(1)
    .single()
  return data!.id as string
}
