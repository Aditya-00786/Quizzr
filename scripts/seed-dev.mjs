#!/usr/bin/env node
/**
 * Seeds a demo course into the LOCAL Supabase stack so the app can be driven by
 * hand — on a laptop and on a real phone.
 *
 * This is not the RLS harness. That one mints random personas, asserts, and
 * deletes everything. This one creates stable, memorable accounts that stay put,
 * because a human is going to log in as them repeatedly.
 *
 * It refuses to run against anything but a loopback Supabase URL. It creates
 * users and deletes users, and doing that to the hosted project — which has real
 * student accounts on it — must not be one mistyped env var away.
 *
 *   node scripts/seed-dev.mjs            seed (wipes and recreates the demo)
 *   node scripts/seed-dev.mjs --clean    remove the demo, leave nothing behind
 */

import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DOMAIN = 'goa.bits-pilani.ac.in'
const PASSWORD = 'quizzr123'
// Delivery settings live on the quiz, not on each question.
const QUIZ_TRANSITION_MS = 5_000

// ---------------------------------------------------------------------------
// env

function loadEnv() {
  // .env.local wins over .env, matching Vite's own precedence.
  const env = {}
  for (const file of ['.env', '.env.local']) {
    let text
    try {
      text = readFileSync(join(ROOT, file), 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line)
      if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  }
  return env
}

const env = loadEnv()
const URL_ = env.VITE_SUPABASE_URL
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY_LOCAL ?? env.SUPABASE_SERVICE_ROLE_KEY

if (!URL_) {
  console.error('No VITE_SUPABASE_URL. Is .env.local present?')
  process.exit(1)
}

// The guard. Local-only, and not negotiable by flag.
if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(URL_.replace(/\/$/, ''))) {
  console.error(`\nRefusing to run: VITE_SUPABASE_URL is ${URL_}`)
  console.error('This script creates and deletes auth users. It only runs against a')
  console.error('local `supabase start` stack, never a hosted project.\n')
  process.exit(1)
}

// The local stack's service key is fixed and public (it ships in the CLI), so
// falling back to it is safe and saves a setup step.
const LOCAL_SERVICE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const admin = createClient(URL_, isLocalKey(SERVICE_KEY) ? SERVICE_KEY : LOCAL_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

function isLocalKey(key) {
  // The hosted service-role key would work against nothing here, and using it
  // by accident is exactly what the guard above is for. Prefer the local one.
  return typeof key === 'string' && key.includes('supabase-demo')
}

// ---------------------------------------------------------------------------
// the cast

// Two demo courses, each owned by its own professor, so a student on both sees
// a dashboard with more than one course and a professor sees only their own.
const DSA = 'DEMO-CS-F211'
const CP = 'DEMO-CS-F111'

// `courses` maps a course code to the person's role in it.
const STAFF = [
  { email: `prof.demo@${DOMAIN}`, name: 'Prof. Anjali Rao', courses: { [DSA]: 'owner' }, note: `Owner of ${DSA} + may create courses` },
  { email: `ta.demo@${DOMAIN}`, name: 'Vikram Shah', courses: { [DSA]: 'ta' }, note: 'TA — runs sessions; no delete, no settings, no new courses' },
  { email: `shubhangi.demo@${DOMAIN}`, name: 'Prof. Shubhangi G', courses: { [CP]: 'owner' }, note: `Owner of ${CP} + may create courses` },
]

// `sections` maps a course code to the student's section in it; a course
// missing from the map is one they are not on.
const STUDENTS = [
  { email: `f20230101@${DOMAIN}`, name: 'Aarav Sharma', display: 'Aarav Sharma', bits: '2023A7PS0101G', sections: { [DSA]: 'A', [CP]: 'A' }, note: 'Normal student; on both courses' },
  { email: `f20230102@${DOMAIN}`, name: 'Diya Patel', display: 'Diya Patel', bits: '2023A7PS0102G', sections: { [DSA]: 'A', [CP]: 'A' }, note: 'Normal student; on both courses' },
  { email: `f20230103@${DOMAIN}`, name: 'Kabir Nair', display: 'Kabir Nair', bits: '2023A3PS0103G', sections: { [DSA]: 'A', [CP]: 'B' }, note: 'On both courses, in different sections' },
  { email: `f20230104@${DOMAIN}`, name: 'Meera Iyer', display: 'Meera Iyer', bits: '2023B3A70104G', sections: { [DSA]: 'A' }, note: `Dual degree (B3A7 → f2023 mapping); ${DSA} only` },
  { email: `f20230105@${DOMAIN}`, name: 'Rohan Das', display: 'Rohan Das', bits: '2023A7PS0105G', sections: { [DSA]: 'B', [CP]: 'B' }, note: "Section B in both — use a Section A code to see ERR_WRONG_SECTION" },
]

const EXTRAS = [
  { email: `f20230199@${DOMAIN}`, name: 'Ishaan Verma', note: 'Campus account, NOT on the roster → ERR_NOT_ENROLLED + request access' },
  { email: 'outsider.demo@gmail.com', name: 'Outside Person', note: 'Wrong domain → ERR_DOMAIN, no way forward' },
]

const ALL = [...STAFF, ...STUDENTS, ...EXTRAS]

// Eight questions for a quiz that delivers five. The pool is deliberately
// larger than the draw, so the two sections get different papers and the
// exhaustion rule is visible in the demo rather than only in the tests.
//
// Each carries its own time — harder ones longer, as an author would set them —
// so the two sections' papers can differ in length too. Some carry an
// explanation, so the projector's answer screen and the student breakdown show
// one and the rest show none.
//
// Deliberately mixed shapes: plain text, inline maths, display maths, and a long
// one, so the phone layout gets tested on more than one.
const DSA_QUESTIONS = [
  {
    text: 'What is the worst-case time complexity of inserting into an unsorted array of length $n$, assuming spare capacity?',
    options: ['$O(1)$', '$O(\\log n)$', '$O(n)$', '$O(n \\log n)$'],
    correct: 0,
    seconds: 30,
    explanation: 'Appending to an array with spare capacity writes one slot; nothing moves.',
  },
  {
    text: 'A binary heap of $n$ elements is stored as an array. The parent of the node at index $i$ (1-indexed) is at:',
    options: ['$\\lfloor i/2 \\rfloor$', '$2i$', '$2i + 1$', '$i - 1$'],
    correct: 0,
    seconds: 30,
  },
  {
    text: 'Solve the recurrence\n\n$$T(n) = 2T(n/2) + n$$\n\nwith $T(1) = 1$.',
    options: ['$\\Theta(n)$', '$\\Theta(n \\log n)$', '$\\Theta(n^2)$', '$\\Theta(\\log n)$'],
    correct: 1,
    seconds: 60,
    explanation: 'By the master theorem: $a = 2$, $b = 2$, $f(n) = n = \\Theta(n^{\\log_2 2})$, so $T(n) = \\Theta(n \\log n)$.',
  },
  {
    text: 'Which traversal of a **binary search tree** visits keys in ascending order?',
    options: ['Pre-order', 'In-order', 'Post-order', 'Level-order'],
    correct: 1,
    seconds: 20,
    explanation: 'In-order visits left subtree, node, right subtree — smallest to largest in a BST.',
  },
  {
    text: 'You are given a linked list and must detect whether it contains a cycle, using $O(1)$ extra space. Which approach works?',
    options: [
      'Store every visited node in a hash set',
      "Floyd's tortoise and hare — two pointers at different speeds",
      'Sort the list first, then scan for duplicates',
      'Reverse the list and compare with the original',
    ],
    correct: 1,
    seconds: 45,
    explanation: 'Two pointers moving at speeds 1 and 2 meet inside a cycle if there is one, using $O(1)$ space.',
  },
  {
    text: 'What is the height of a complete binary tree with $n$ nodes?',
    options: ['$\\Theta(\\log n)$', '$\\Theta(n)$', '$\\Theta(\\sqrt{n})$', '$\\Theta(1)$'],
    correct: 0,
    seconds: 30,
  },
  {
    text: 'Which of these is **not** a stable sorting algorithm?',
    options: ['Merge sort', 'Insertion sort', 'Quicksort', 'Counting sort'],
    correct: 2,
    seconds: 30,
    explanation: "Quicksort's partitioning can move equal keys past each other.",
  },
  {
    text: 'A hash table with chaining holds $n$ keys in $m$ buckets. What is the expected cost of a lookup under simple uniform hashing?',
    options: ['$\\Theta(1 + n/m)$', '$\\Theta(n)$', '$\\Theta(\\log n)$', '$\\Theta(m)$'],
    correct: 0,
    seconds: 45,
  },
]

// Seven for a quiz that delivers four: the same pool-larger-than-the-draw rule,
// in plain C, with code spans so the phone layout sees monospace too.
const CP_QUESTIONS = [
  {
    text: 'What does `printf("%d", 7 / 2);` print in C?',
    options: ['`3`', '`3.5`', '`4`', '`3.0`'],
    correct: 0,
    seconds: 30,
    explanation: 'Both operands are `int`, so `/` is integer division and truncates to `3`.',
  },
  {
    text: 'Which loop always runs its body at least once?',
    options: ['`while`', '`for`', '`do … while`', 'None of them'],
    correct: 2,
    seconds: 20,
  },
  {
    text: 'In C, `sizeof(char)` is:',
    options: ['Always 1', 'Always 2', 'Always 4', 'Machine-dependent'],
    correct: 0,
    seconds: 20,
    explanation: 'The C standard defines `sizeof(char)` as exactly 1.',
  },
  {
    text: 'Given `int a[5];`, what is the index of the last element?',
    options: ['`5`', '`4`', '`6`', '`-1`'],
    correct: 1,
    seconds: 20,
    explanation: 'Indexes run from 0, so the last of 5 elements is at index 4.',
  },
  {
    text: 'Which operator gives the remainder of integer division?',
    options: ['`%`', '`/`', '`//`', '`mod`'],
    correct: 0,
    seconds: 20,
  },
  {
    text: 'How many times does the body of `for (int i = 0; i < 10; i += 3)` run?',
    options: ['3', '4', '9', '10'],
    correct: 1,
    seconds: 45,
    explanation: '`i` takes 0, 3, 6, 9: four iterations.',
  },
  {
    text: 'A function that calls itself is called:',
    options: ['Recursive', 'Iterative', 'Inline', 'Static'],
    correct: 0,
    seconds: 20,
  },
]

// Each course: its owner (who opens its sessions), its bank and its first quiz.
// The draw is smaller than the pool so the sections get different papers.
const COURSES = [
  {
    code: DSA,
    name: 'Data Structures & Algorithms (demo)',
    owner: STAFF[0].email,
    bank: 'Midsem revision (demo)',
    quiz: 'Quiz 1 — trees and recurrences',
    questions: DSA_QUESTIONS,
    draw: 5,
  },
  {
    code: CP,
    name: 'Computer Programming (demo)',
    owner: STAFF[2].email,
    bank: 'Lab revision (demo)',
    quiz: 'Quiz 1 — C basics and control flow',
    questions: CP_QUESTIONS,
    draw: 4,
  },
]

// ---------------------------------------------------------------------------
// helpers

/**
 * Opens a session per section through the create_session Edge Function.
 *
 * Called as the course's owner rather than with the service key, because the
 * function checks run_sessions on the caller — which is the behaviour worth
 * exercising.
 */
async function createSessions(ownerEmail, quizId, sections) {
  const anonKey = env.VITE_SUPABASE_ANON_KEY
  const asProf = createClient(URL_, anonKey, { auth: { persistSession: false } })
  const signedIn = await asProf.auth.signInWithPassword({
    email: ownerEmail,
    password: PASSWORD,
  })
  if (signedIn.error) throw new Error(`sign in as prof: ${signedIn.error.message}`)
  const token = signedIn.data.session.access_token

  const created = []
  for (const [name, sectionId] of sections) {
    let body
    try {
      const response = await fetch(`${URL_}/functions/v1/create_session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          apikey: anonKey,
        },
        body: JSON.stringify({ quizId, sectionId }),
      })
      body = await response.json()
    } catch (e) {
      console.error(`\n  Could not reach create_session (${e.message}).`)
      console.error('  Run `npx supabase functions serve`, then re-run the seed.')
      console.error('  The course and roster are seeded; only the sessions are missing.\n')
      return created
    }
    if (!body.ok) {
      console.error(`\n  create_session refused for ${name}: ${body.error}\n`)
      return created
    }
    created.push({ name, joinCode: body.joinCode, reused: body.reusedCount, lengthMs: body.lengthMs })
  }
  return created
}

const must = (result, what) => {
  if (result.error) throw new Error(`${what}: ${result.error.message}`)
  return result.data
}

async function deleteUsersByEmail(emails) {
  const wanted = new Set(emails.map((e) => e.toLowerCase()))
  // Paginate: listUsers caps per page, and a dev stack accumulates accounts.
  for (let page = 1; page <= 20; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    const users = data?.users ?? []
    for (const u of users) {
      if (wanted.has((u.email ?? '').toLowerCase())) await admin.auth.admin.deleteUser(u.id)
    }
    if (users.length < 200) break
  }
}

async function clean() {
  // The course cascades to sections, roster, banks, quizzes, sessions, answers.
  for (const course of COURSES) {
    must(await admin.from('courses').delete().eq('course_code', course.code), `delete ${course.code}`)
  }
  for (const person of STAFF) {
    await admin.rpc('revoke_course_creation', { p_email: person.email })
  }
  await deleteUsersByEmail(ALL.map((p) => p.email))
}

/**
 * The address a phone on the same Wi-Fi can actually reach.
 *
 * "First non-internal IPv4" is wrong on a Mac running Docker: it returns a
 * virtual interface (feth2730, 10.187.116.185 here) that nothing else on the
 * network can route to, and Kong is not listening on it either — so the printed
 * URL fails on the phone with no clue why. Prefer the real interfaces by name
 * and skip the virtual ones outright.
 */
const VIRTUAL = /^(feth|bridge|utun|llw|awdl|vmenet|ap\d|anpi|lo)/

function lanIp() {
  const nets = networkInterfaces()
  const usable = (name) =>
    (nets[name] ?? []).filter((n) => n.family === 'IPv4' && !n.internal).map((n) => n.address)

  // en0 is Wi-Fi on a Mac, en1 the usual wired/second adaptor.
  for (const name of ['en0', 'en1']) {
    const [first] = usable(name)
    if (first) return first
  }
  for (const name of Object.keys(nets)) {
    if (VIRTUAL.test(name)) continue
    const [first] = usable(name)
    if (first) return first
  }
  return null
}

// ---------------------------------------------------------------------------

/** One course: settings, two sections, staff, roster, a published bank, a quiz. */
async function seedCourse(spec) {
  const course = must(
    await admin.from('courses').insert({ course_code: spec.code, course_name: spec.name }).select('id').single(),
    `courses ${spec.code}`,
  )
  const courseId = course.id

  must(await admin.from('course_settings').insert({ course_id: courseId, drop_lowest_n: 1 }), 'course_settings')

  const sections = must(
    await admin
      .from('sections')
      .insert([
        { course_id: courseId, name: 'Section A' },
        { course_id: courseId, name: 'Section B' },
      ])
      .select('id, name'),
    'sections',
  )
  const sectionId = {
    A: sections.find((s) => s.name === 'Section A').id,
    B: sections.find((s) => s.name === 'Section B').id,
  }

  // ---- staff. Must not collide with a roster email (§3.2 rejects that).
  const staff = STAFF.filter((s) => s.courses[spec.code])
  must(
    await admin
      .from('course_members')
      .insert(staff.map((s) => ({ course_id: courseId, email: s.email, role: s.courses[spec.code] }))),
    'course_members',
  )

  // ---- roster
  must(
    await admin.from('roster').insert(
      STUDENTS.filter((s) => s.sections[spec.code]).map((s) => ({
        course_id: courseId,
        section_id: sectionId[s.sections[spec.code]],
        student_name: s.name,
        bits_id: s.bits,
        email: s.email,
        display_name: s.display,
        added_via: 'csv',
      })),
    ),
    'roster',
  )

  // ---- bank, version, questions, options
  const bank = must(
    await admin.from('question_banks').insert({ course_id: courseId, title: spec.bank }).select('id').single(),
    'question_banks',
  )
  const version = must(
    await admin.from('bank_versions').insert({ bank_id: bank.id, version_no: 0 }).select('id').single(),
    'bank_versions',
  )

  // No snapshots built here: create_session freezes them when it deals a
  // section's paper, which is the only place that should decide what a session
  // delivers.
  const insertQuestions = async (versionId) => {
    for (const [i, q] of spec.questions.entries()) {
      const question = must(
        await admin
          .from('questions')
          .insert({
            bank_version_id: versionId,
            order_index: i,
            text_md: q.text,
            time_limit_ms: q.seconds * 1000,
            explanation_md: q.explanation ?? null,
          })
          .select('id')
          .single(),
        `questions[${i}]`,
      )
      must(
        await admin
          .from('question_options')
          .insert(
            q.options.map((text, j) => ({
              question_id: question.id,
              order_index: j,
              text_md: text,
              is_correct: j === q.correct,
            })),
          )
          .select('id'),
        `options[${i}]`,
      )
    }
  }

  await insertQuestions(version.id)

  must(
    await admin
      .from('bank_versions')
      .update({ is_published: true, published_at: new Date().toISOString() })
      .eq('id', version.id),
    'publish bank_version',
  )

  // Publishing opens the next draft with the same questions (publish_bank does
  // exactly this), so the demo bank has a draft to edit and import into.
  const draft = must(
    await admin
      .from('bank_versions')
      .insert({ bank_id: bank.id, version_no: 1 })
      .select('id')
      .single(),
    'draft bank_version',
  )
  await insertQuestions(draft.id)

  // ---- the quiz; its sessions are opened later, once the owner's account exists
  const quiz = must(
    await admin
      .from('quizzes')
      .insert({
        course_id: courseId,
        title: spec.quiz,
        bank_version_id: version.id,
        scheduled_for: new Date().toISOString(),
        state: 'planned',
        question_count: spec.draw,
        transition_ms: QUIZ_TRANSITION_MS,
      })
      .select('id')
      .single(),
    'quizzes',
  )

  return { spec, quizId: quiz.id, sectionId }
}

async function seed() {
  console.log(`Seeding ${URL_} …\n`)
  await clean()

  // ---- courses: sections, staff, roster, bank, quiz
  const quizzes = []
  for (const spec of COURSES) quizzes.push(await seedCourse(spec))

  // ---- who may create courses.
  //
  // Platform-level and allowlisted, so it does not follow from being an owner of
  // a course — a fresh seed would otherwise leave nobody able to create the next
  // one. Only the professors get it: the TA has real capability inside a course
  // and still cannot stand up new ones, which is the distinction worth being
  // able to see in the demo.
  for (const course of COURSES) {
    const grant = await admin.rpc('grant_course_creation', { p_email: course.owner, p_note: 'demo seed' })
    if (grant.error) throw new Error(`grant_course_creation: ${grant.error.message}`)
  }

  // ---- auth users
  for (const person of ALL) {
    const created = await admin.auth.admin.createUser({
      email: person.email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: person.name },
    })
    if (created.error) throw new Error(`createUser(${person.email}): ${created.error.message}`)
  }

  // ---- sessions, dealt by the real draw.
  //
  // Not written here. Each section's paper comes from create_session, which runs
  // core/questionDraw.ts — so the demo exercises the same code as production and
  // this script grows no second, drifting copy of the draw. It runs after the
  // accounts exist because the function is called as each course's owner, whose
  // run_sessions capability is the thing worth exercising.
  const sessionsCreated = []
  for (const q of quizzes) {
    const opened = await createSessions(q.spec.owner, q.quizId, [
      ['Section A', q.sectionId.A],
      ['Section B', q.sectionId.B],
    ])
    sessionsCreated.push(...opened.map((o) => ({ ...o, course: q.spec })))
  }

  // ---- the persona list the dev sign-in panel offers as one-tap buttons.
  // A file rather than an env var, so re-seeding needs no dev-server restart.
  // Served by a dev-only Vite middleware (see vite.config.ts) rather than from
  // public/, which Vite copies into dist/ — this password shipped in a build
  // once already.
  writeFileSync(
    join(ROOT, '.dev-personas.json'),
    `${JSON.stringify(
      {
        password: PASSWORD,
        // Generated per section by create_session, so it changes each seed.
        joinCodes: sessionsCreated.map((x) => ({
          section: `${x.course.code.replace('DEMO-', '')} ${x.name}`,
          joinCode: x.joinCode,
        })),
        personas: [
          ...STAFF.map((s) => ({
            email: s.email,
            name: s.name,
            kind: 'staff',
            label: Object.entries(s.courses).map(([code, role]) => `${role} · ${code.replace('DEMO-', '')}`).join(', '),
          })),
          ...STUDENTS.map((s) => ({
            email: s.email,
            name: s.name,
            kind: 'student',
            label: Object.entries(s.sections).map(([code, sec]) => `${code.replace('DEMO-', '')} ${sec}`).join(' · '),
          })),
          ...EXTRAS.map((s) => ({ email: s.email, name: s.name, kind: 'edge', label: 'edge case' })),
        ],
      },
      null,
      2,
    )}\n`,
  )

  // ---- report
  const ip = lanIp()
  const pad = (s, n) => String(s).padEnd(n)

  for (const spec of COURSES) {
    console.log(`Course     ${spec.code} — ${spec.name}`)
    const seconds = spec.questions.map((q) => q.seconds)
    console.log(
      `Quiz       ${spec.quiz} — ${spec.draw} of ${spec.questions.length} in the pool, ${Math.min(...seconds)}–${Math.max(...seconds)}s per question`,
    )
    const opened = sessionsCreated.filter((x) => x.course === spec)
    if (opened.length > 0) {
      for (const s of opened) {
        console.log(
          `           ${pad(s.name, 10)} join code ${s.joinCode}` +
            (s.lengthMs ? `  ${Math.round(s.lengthMs / 1000)}s of questions` : '') +
            (s.reused > 0 ? `  (${s.reused} question(s) reused from another section)` : '  (all fresh)'),
        )
      }
    } else {
      console.log(`           no sessions — open them from /admin, or serve functions and re-seed`)
    }
    console.log('')
  }
  console.log(`Password   ${PASSWORD}   (every account below)\n`)

  console.log(`${pad('EMAIL', 38)}${pad('WHO', 20)}WHAT IT DEMONSTRATES`)
  console.log('-'.repeat(110))
  for (const p of [...STAFF, ...STUDENTS, ...EXTRAS]) {
    console.log(`${pad(p.email, 38)}${pad(p.name, 20)}${p.note}`)
  }

  console.log(`\nLaptop     http://localhost:5173`)
  if (ip) {
    console.log(`Phone      http://${ip}:5173        (same Wi-Fi; run npm run dev -- --host)`)
  } else {
    console.log('Phone      no LAN address found — is Wi-Fi connected?')
  }
  console.log('\nStudents sign in at /, staff at /admin. Dev sign-in is the dashed')
  console.log('panel at the bottom of either page — it now lists these accounts.')
}

const run = process.argv.includes('--clean') ? clean : seed
run()
  .then(() => {
    if (process.argv.includes('--clean')) console.log('Demo data removed.')
  })
  .catch((e) => {
    console.error(`\nFailed: ${e.message}`)
    process.exit(1)
  })
