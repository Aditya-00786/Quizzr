/**
 * Load test — PRD §13 targets and acceptance test 48.
 *
 *   test 48: 400 simulated clients, 12 questions, all submitting within 2s of
 *   question start -> p95 ack <= 500 ms, zero lost answers, distribution totals
 *   exactly match stored rows.
 *
 * WHAT THIS MEASURES, AND WHAT IT DOES NOT
 *
 * It measures the server path under real concurrency: PostgREST, the
 * submit_answer function, the per-answer trigger, and Postgres row contention.
 * That is the part that either holds at 400 or does not, and the part no amount
 * of reasoning can settle.
 *
 * It does NOT measure 400 phones on campus Wi-Fi. All the load comes from one
 * machine over one connection, so the latency figures inherit this host's
 * network rather than a lecture theatre's. Against a local stack they exclude
 * the network almost entirely, which is the right way to see whether the
 * DATABASE holds; against hosted they include one fast connection, not 400
 * contended ones. §13's p95 target is only truly answered by the pilot.
 *
 * Students are simulated with MINTED JWTs rather than created auth users, which
 * is possible because identity here is the email claim: auth_email() reads it
 * from the JWT and every policy matches the roster on email. submit_answer is a
 * PostgREST RPC, so it never calls the auth service. Staff still need a real
 * user, because Edge Functions verify the token with getUser().
 *
 * Usage:
 *   node scripts/load-test.mjs                  # 400 clients, 12 questions, local
 *   node scripts/load-test.mjs --clients 60     # smaller run
 *   node scripts/load-test.mjs --questions 3
 */

import { createClient } from '@supabase/supabase-js'
import { createHmac } from 'node:crypto'
import http from 'node:http'

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : args[i + 1]
}

const CLIENTS = Number(flag('clients', 400))
const QUESTIONS = Number(flag('questions', 12))
const SUBMIT_WINDOW_MS = Number(flag('window', 2000))
const PREFIX = 'quizzr-loadtest'
const DOMAIN = 'goa.bits-pilani.ac.in'

// The local stack's well-known JWT secret. A hosted run would need the
// project's own secret, which is deliberately not read from anywhere here.
const LOCAL = {
  url: 'http://127.0.0.1:54321',
  anon: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0',
  service:
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU',
  jwtSecret: 'super-secret-jwt-token-with-at-least-32-characters-long',
}

const OWNER_EMAIL = `${PREFIX}.owner@${DOMAIN}`
const OWNER_PASSWORD = `${PREFIX}-${'z'.repeat(16)}!A9`

const admin = createClient(LOCAL.url, LOCAL.service, { auth: { persistSession: false } })

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const b64url = (input) =>
  Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')

/** A student JWT. Only the email claim matters to any policy in the system. */
function mintJwt(email) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = b64url(
    JSON.stringify({
      aud: 'authenticated',
      role: 'authenticated',
      sub: '00000000-0000-4000-8000-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0'),
      email,
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  )
  const sig = createHmac('sha256', LOCAL.jwtSecret)
    .update(`${header}.${payload}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
  return `${header}.${payload}.${sig}`
}

async function one(p, label) {
  const r = await p
  if (r.error) throw new Error(`${label}: ${r.error.message}`)
  return r.data
}

function percentile(sorted, p) {
  if (sorted.length === 0) return NaN
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[i]
}

function summarise(label, values) {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    label,
    n: sorted.length,
    min: Math.round(sorted[0] ?? 0),
    p50: Math.round(percentile(sorted, 50)),
    p95: Math.round(percentile(sorted, 95)),
    p99: Math.round(percentile(sorted, 99)),
    max: Math.round(sorted[sorted.length - 1] ?? 0),
    mean: Math.round(sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1)),
  }
}

async function cleanup() {
  await admin.from('courses').delete().like('course_code', `${PREFIX}%`)
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 })
  for (const u of data?.users ?? []) {
    if ((u.email ?? '').startsWith(PREFIX)) await admin.auth.admin.deleteUser(u.id)
  }
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

async function seed() {
  process.stdout.write(`seeding ${CLIENTS} students, ${QUESTIONS} questions… `)
  await cleanup()

  await admin.auth.admin.createUser({
    email: OWNER_EMAIL,
    password: OWNER_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'Load Owner' },
  })

  const course = await one(
    admin
      .from('courses')
      .insert({ course_code: `${PREFIX}-${Date.now().toString().slice(-6)}`, course_name: 'Load test' })
      .select('id')
      .single(),
    'course',
  )
  await one(admin.from('course_settings').insert({ course_id: course.id }).select('course_id').single(), 'settings')
  await one(
    admin.from('course_members').insert({ course_id: course.id, email: OWNER_EMAIL, role: 'owner' }).select('id').single(),
    'member',
  )
  const section = await one(
    admin.from('sections').insert({ course_id: course.id, name: 'L1' }).select('id').single(),
    'section',
  )

  // Roster in chunks: 400 single inserts would dominate the setup time.
  const emails = Array.from({ length: CLIENTS }, (_, i) => `${PREFIX}.s${i}@${DOMAIN}`)
  for (let i = 0; i < emails.length; i += 100) {
    await one(
      admin
        .from('roster')
        .insert(
          emails.slice(i, i + 100).map((email, j) => ({
            course_id: course.id,
            section_id: section.id,
            student_name: `Student ${i + j}`,
            email,
            display_name: `Student ${i + j}`,
            added_via: 'csv',
          })),
        )
        .select('id'),
      'roster',
    )
  }

  const roster = await one(
    admin.from('roster').select('id, email').eq('course_id', course.id),
    'roster read',
  )
  const rosterByEmail = new Map(roster.map((r) => [r.email, r.id]))

  const bank = await one(
    admin.from('question_banks').insert({ course_id: course.id, title: 'Load bank' }).select('id').single(),
    'bank',
  )
  const version = await one(
    admin.from('bank_versions').insert({ bank_id: bank.id, version_no: 0 }).select('id').single(),
    'version',
  )

  const questions = []
  for (let i = 0; i < QUESTIONS; i++) {
    const q = await one(
      admin
        .from('questions')
        .insert({ bank_version_id: version.id, order_index: i, text_md: `Load question ${i + 1}` })
        .select('id')
        .single(),
      'question',
    )
    const options = await one(
      admin
        .from('question_options')
        .insert(
          ['A', 'B', 'C', 'D'].map((t, j) => ({
            question_id: q.id,
            order_index: j,
            text_md: t,
            is_correct: j === 0,
          })),
        )
        .select('id, order_index'),
      'options',
    )
    questions.push({
      id: q.id,
      options: options.sort((a, b) => a.order_index - b.order_index).map((o) => o.id),
    })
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

  const quiz = await one(
    admin
      .from('quizzes')
      .insert({ course_id: course.id, title: 'Load quiz', bank_version_id: version.id })
      .select('id')
      .single(),
    'quiz',
  )
  const session = await one(
    admin
      .from('sessions')
      .insert({ quiz_id: quiz.id, section_id: section.id, join_code: 'LOADAA', state: 'LOBBY' })
      .select('id')
      .single(),
    'session',
  )

  await one(
    admin
      .from('session_questions')
      .insert(
        questions.map((q, i) => ({
          session_id: session.id,
          question_id: q.id,
          order_index: i,
          snapshot: {
            textMd: `Load question ${i + 1}`,
            // Long enough that the deadline never closes a question mid-run.
            timeLimitMs: 300_000,
            basePoints: 1000,
            options: q.options.map((id, j) => ({ optionId: id, orderIndex: j, textMd: 'ABCD'[j] })),
          },
        })),
      )
      .select('session_id'),
    'session_questions',
  )

  const owner = createClient(LOCAL.url, LOCAL.anon, { auth: { persistSession: false } })
  const signedIn = await owner.auth.signInWithPassword({ email: OWNER_EMAIL, password: OWNER_PASSWORD })
  if (signedIn.error) throw new Error(`owner sign-in: ${signedIn.error.message}`)

  console.log('done')
  return { courseId: course.id, sessionId: session.id, questions, emails, rosterByEmail, owner }
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/**
 * node:http with a tuned keep-alive agent, not global fetch.
 *
 * 400 simultaneous sockets from one process exhausts undici's pool
 * (UND_ERR_SOCKET on roughly 40% of calls) — a limit of THIS PROCESS and the
 * local gateway, not of Postgres. Four hundred real phones each hold their own
 * connection to the edge, which is a different topology altogether.
 *
 * Connection reuse keeps the socket count sane while preserving the property
 * that actually stresses the database: the ARRIVAL RATE. All 400 submissions
 * still land inside the 2s window, all contending on the same
 * session_questions row through the answer trigger, which is the serialisation
 * point §13's target is really about.
 */
const agent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 96,
  maxFreeSockets: 96,
  scheduling: 'fifo',
})

const endpoint = new URL(LOCAL.url)

function post(path, token, body) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body)
    const started = performance.now()
    const request = http.request(
      {
        agent,
        host: endpoint.hostname,
        port: endpoint.port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          apikey: LOCAL.anon,
          Authorization: `Bearer ${token}`,
        },
      },
      (response) => {
        let raw = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => (raw += chunk))
        response.on('end', () => {
          const elapsed = performance.now() - started
          let parsed = null
          try {
            parsed = JSON.parse(raw)
          } catch {
            /* a non-JSON body is still recorded as a failure below */
          }
          resolve({
            ok: response.statusCode !== undefined && response.statusCode < 400,
            status: response.statusCode,
            payload: parsed,
            elapsed,
          })
        })
      },
    )
    request.on('error', (e) =>
      resolve({ ok: false, status: 0, payload: { socketError: e.code ?? e.message }, elapsed: performance.now() - started }),
    )
    request.end(payload)
  })
}

/**
 * One retry on a transient socket error, because a dropped connection from the
 * load generator is not a lost answer from the platform — and conflating the
 * two would let a client-side limit read as a server-side failure.
 */
async function rpc(token, name, body) {
  const path = `/rest/v1/rpc/${name}`
  let attempt = await post(path, token, body)
  if (!attempt.ok && attempt.status === 0) {
    socketRetries += 1
    attempt = await post(path, token, body)
  }
  return attempt
}

let socketRetries = 0

async function advance(owner, sessionId, action, from) {
  const { data, error } = await owner.functions.invoke('advance_session', {
    body: { sessionId, expectedFromState: from, action },
  })
  if (error) {
    let detail = error.message
    try {
      detail = JSON.stringify(await error.context.json())
    } catch {
      /* keep the transport message */
    }
    throw new Error(`advance ${action}: ${detail}`)
  }
  return data
}

async function run() {
  const fx = await seed()
  const tokens = new Map(fx.emails.map((email) => [email, mintJwt(email)]))

  // ---- join
  process.stdout.write(`joining ${CLIENTS} clients… `)
  const joinStart = performance.now()
  const joins = await Promise.all(
    fx.emails.map((email) => rpc(tokens.get(email), 'join_session', { p_join_code: 'LOADAA' })),
  )
  const joinFailures = joins.filter((j) => !j.ok || j.payload?.ok !== true)
  console.log(
    `${Math.round(performance.now() - joinStart)}ms, ${joinFailures.length} failures`,
  )
  if (joinFailures.length > 0) {
    console.log('  first failure:', JSON.stringify(joinFailures[0]).slice(0, 300))
  }

  const results = []
  const allAcks = []
  let lost = 0
  let distributionMismatches = 0

  for (let qi = 0; qi < QUESTIONS; qi++) {
    const question = fx.questions[qi]

    await advance(fx.owner, fx.sessionId, qi === 0 ? 'START' : 'NEXT', qi === 0 ? 'LOBBY' : 'SHOWING_STATS')
    if (qi > 0) await advance(fx.owner, fx.sessionId, 'COUNTDOWN_ELAPSED', 'TRANSITION_COUNTDOWN')

    // Every client submits within the window, jittered — a thundering herd at
    // t=0 would be a kinder test than reality, not a harsher one, because
    // Postgres would batch the contention.
    const chosen = new Map()
    const submits = fx.emails.map(async (email, i) => {
      const optionIndex = i % 4
      const optionId = question.options[optionIndex]
      chosen.set(email, optionId)
      await new Promise((r) => setTimeout(r, Math.random() * SUBMIT_WINDOW_MS))
      return await rpc(tokens.get(email), 'submit_answer', {
        p_session_id: fx.sessionId,
        p_question_id: question.id,
        p_option_id: optionId,
      })
    })

    const acks = await Promise.all(submits)
    const accepted = acks.filter((a) => a.ok && a.payload?.accepted === true)
    const rejected = acks.filter((a) => !a.ok || a.payload?.accepted !== true)
    const latencies = acks.map((a) => a.elapsed)
    allAcks.push(...latencies)

    await advance(fx.owner, fx.sessionId, 'FORCE_CLOSE', 'QUESTION_ACTIVE')

    // ---- integrity: zero lost answers
    const stored = await admin
      .from('answers')
      .select('option_id, student_id')
      .eq('session_id', fx.sessionId)
      .eq('question_id', question.id)

    const storedRows = stored.data ?? []
    if (storedRows.length !== accepted.length) {
      lost += Math.abs(accepted.length - storedRows.length)
    }

    // ---- integrity: the distribution the phones were shown must equal the rows
    const session = await admin
      .from('sessions')
      .select('reveal_payload')
      .eq('id', fx.sessionId)
      .single()
    const distribution = session.data?.reveal_payload?.distribution ?? {}

    const counted = {}
    for (const row of storedRows) counted[row.option_id] = (counted[row.option_id] ?? 0) + 1

    let mismatch = false
    for (const optionId of question.options) {
      if ((distribution[optionId] ?? 0) !== (counted[optionId] ?? 0)) mismatch = true
    }
    const distributionTotal = Object.values(distribution).reduce((a, b) => a + b, 0)
    if (mismatch || distributionTotal !== storedRows.length) {
      distributionMismatches += 1
    }

    const stats = summarise(`q${qi + 1}`, latencies)
    results.push({ ...stats, accepted: accepted.length, rejected: rejected.length, stored: storedRows.length, mismatch })
    console.log(
      `  q${String(qi + 1).padStart(2)}  ack p50 ${String(stats.p50).padStart(4)}ms  p95 ${String(stats.p95).padStart(5)}ms  p99 ${String(stats.p99).padStart(5)}ms  max ${String(stats.max).padStart(5)}ms  stored ${storedRows.length}/${accepted.length}${mismatch ? '  DISTRIBUTION MISMATCH' : ''}`,
    )
    if (rejected.length > 0) {
      console.log(`        ${rejected.length} rejected, first:`, JSON.stringify(rejected[0]?.payload).slice(0, 200))
    }
  }

  await advance(fx.owner, fx.sessionId, 'END', 'SHOWING_STATS')

  // ---- §13: recompute_standings target
  const recomputeStart = performance.now()
  const recompute = await fx.owner.functions.invoke('recompute_standings', {
    body: { action: 'recompute', courseId: fx.courseId },
  })
  const recomputeMs = Math.round(performance.now() - recomputeStart)
  // A failed call is fast. Reporting its duration against the target read as a
  // PASS the first time this ran, next to the error that caused it — so the
  // outcome is now gated on success, not elapsed time.
  const recomputeOk = !recompute.error && recompute.data?.ok === true
  let recomputeDetail = ''
  if (recompute.error) {
    try {
      recomputeDetail = (await recompute.error.context.text()).slice(0, 300)
    } catch {
      recomputeDetail = recompute.error.message
    }
  }

  // ---- verdict
  const overall = summarise('all', allAcks)
  const target = 500

  console.log('\n=== test 48 ===')
  console.log(`clients                ${CLIENTS}`)
  console.log(`questions              ${QUESTIONS}`)
  console.log(`submissions            ${allAcks.length}`)
  console.log(`ack p50                ${overall.p50} ms`)
  console.log(`ack p95                ${overall.p95} ms   (target <= ${target} ms)  ${overall.p95 <= target ? 'PASS' : 'FAIL'}`)
  console.log(`ack p99                ${overall.p99} ms`)
  console.log(`ack max                ${overall.max} ms`)
  console.log(`lost answers           ${lost}   ${lost === 0 ? 'PASS' : 'FAIL'}`)
  console.log(`client socket retries  ${socketRetries}   (load generator, not the platform)`)
  console.log(`distribution mismatches ${distributionMismatches}   ${distributionMismatches === 0 ? 'PASS' : 'FAIL'}`)
  console.log(
    `recompute_standings    ${recomputeMs} ms   (target <= 5000 ms)  ${
      recomputeOk ? (recomputeMs <= 5000 ? 'PASS' : 'FAIL') : 'FAIL — the call itself failed'
    }`,
  )
  if (recomputeDetail) console.log(`  ${recomputeDetail}`)

  const pass =
    overall.p95 <= target && lost === 0 && distributionMismatches === 0 && recomputeOk
  console.log(`\ntest 48: ${pass ? 'PASS' : 'FAIL'}`)

  await cleanup()
  process.exit(pass ? 0 : 1)
}

run().catch(async (e) => {
  console.error('\nload test failed:', e.message)
  await cleanup()
  process.exit(1)
})
