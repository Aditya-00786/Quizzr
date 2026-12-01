/**
 * Question banks and versions (PRD §9.2).
 *
 * Publishing goes through the publish_bank Edge Function so validation uses the
 * same core/ code as everything else. Everything here is draft-time editing,
 * which the database blocks outright once a version is published.
 */

import { assertOk, supabase, UserError } from './client.ts'
import { uuidv7 } from '../core/ids.ts'
import type { QuestionDraft } from '../core/types.ts'
import type { ImportedQuestion } from '../core/questionSheet.ts'

export interface Bank {
  id: string
  courseId: string
  title: string
  speedWeight: number
  latencyGraceMs: number
  draftVersionId: string | null
  draftVersionNo: number | null
  publishedVersionCount: number
  questionCount: number
}

export interface BankVersion {
  id: string
  bankId: string
  versionNo: number
  isPublished: boolean
  publishedAt: string | null
  questionCount: number
}

export async function listBanks(courseId: string): Promise<Bank[]> {
  const rows = assertOk(
    await supabase
      .from('question_banks')
      .select(
        'id, course_id, title, speed_weight, latency_grace_ms, bank_versions(id, version_no, is_published)',
      )
      .eq('course_id', courseId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    'listBanks',
  )

  const banks: Bank[] = []
  for (const r of rows) {
    const versions = (r.bank_versions ?? []) as Array<{
      id: string
      version_no: number
      is_published: boolean
    }>
    const draft = versions
      .filter((v) => !v.is_published)
      .sort((a, b) => b.version_no - a.version_no)[0]

    let questionCount = 0
    if (draft) {
      const { count } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('bank_version_id', draft.id)
      questionCount = count ?? 0
    }

    banks.push({
      id: r.id,
      courseId: r.course_id,
      title: r.title,
      speedWeight: Number(r.speed_weight),
      latencyGraceMs: r.latency_grace_ms,
      draftVersionId: draft?.id ?? null,
      draftVersionNo: draft?.version_no ?? null,
      publishedVersionCount: versions.filter((v) => v.is_published).length,
      questionCount,
    })
  }
  return banks
}

/** A new bank starts with version 0 as its draft. */
export async function createBank(input: {
  courseId: string
  title: string
}): Promise<{ bankId: string; draftVersionId: string }> {
  const bankId = uuidv7()
  assertOk(
    await supabase
      .from('question_banks')
      .insert({
        id: bankId,
        course_id: input.courseId,
        title: input.title,
      })
      .select('id')
      .single(),
    'createBank',
  )

  const draftVersionId = uuidv7()
  assertOk(
    await supabase
      .from('bank_versions')
      .insert({ id: draftVersionId, bank_id: bankId, version_no: 0 })
      .select('id')
      .single(),
    'createBank.version',
  )

  return { bankId, draftVersionId }
}

/**
 * The course a bank belongs to, for gating /admin/banks/:bankId.
 *
 * Returns null when the row is not visible, which RLS makes equivalent to "not
 * yours" — so the caller does not need to distinguish a missing bank from a
 * forbidden one, and must not leak which it was.
 */
export async function getBankCourseId(bankId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('question_banks')
    .select('course_id')
    .eq('id', bankId)
    .maybeSingle()
  if (error) return null
  return (data?.course_id as string | undefined) ?? null
}

/** A bank's title and course code, to name its downloads. */
export async function getBankSummary(
  bankId: string,
): Promise<{ title: string; courseCode: string | null }> {
  const row = assertOk(
    await supabase
      .from('question_banks')
      .select('title, courses(course_code)')
      .eq('id', bankId)
      .single(),
    'getBankSummary',
  )
  const course = row.courses as unknown as { course_code: string } | null
  return { title: row.title as string, courseCode: course?.course_code ?? null }
}

export async function listVersions(bankId: string): Promise<BankVersion[]> {
  const rows = assertOk(
    await supabase
      .from('bank_versions')
      .select('id, bank_id, version_no, is_published, published_at')
      .eq('bank_id', bankId)
      .order('version_no', { ascending: false }),
    'listVersions',
  )

  return await Promise.all(
    rows.map(async (r) => {
      const { count } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('bank_version_id', r.id)
      return {
        id: r.id,
        bankId: r.bank_id,
        versionNo: r.version_no,
        isPublished: r.is_published,
        publishedAt: r.published_at,
        questionCount: count ?? 0,
      }
    }),
  )
}

/** Published versions available to bind a quiz to (§7.2). */
export async function listPublishedVersions(
  courseId: string,
): Promise<Array<{ id: string; label: string; questionCount: number }>> {
  const rows = assertOk(
    await supabase
      .from('bank_versions')
      .select('id, version_no, published_at, question_banks!inner(title, course_id)')
      .eq('is_published', true)
      .eq('question_banks.course_id', courseId)
      .order('published_at', { ascending: false }),
    'listPublishedVersions',
  )

  return await Promise.all(
    rows.map(async (r) => {
      const { count } = await supabase
        .from('questions')
        .select('id', { count: 'exact', head: true })
        .eq('bank_version_id', r.id)
      const bank = r.question_banks as unknown as { title: string }
      return {
        id: r.id,
        label: `${bank.title} · v${r.version_no}`,
        questionCount: count ?? 0,
      }
    }),
  )
}

export async function listQuestions(versionId: string): Promise<QuestionDraft[]> {
  const rows = assertOk(
    await supabase
      .from('questions')
      .select(
        'id, order_index, text_md, time_limit_ms, explanation_md, question_options(id, order_index, text_md, is_correct)',
      )
      .eq('bank_version_id', versionId)
      .order('order_index'),
    'listQuestions',
  )

  return rows.map((q) => ({
    questionId: q.id,
    orderIndex: q.order_index,
    textMd: q.text_md,
    timeLimitMs: q.time_limit_ms,
    explanationMd: q.explanation_md ?? null,
    options: ((q.question_options ?? []) as Array<Record<string, unknown>>)
      .map((o) => ({
        optionId: o.id as string,
        orderIndex: o.order_index as number,
        textMd: o.text_md as string,
        isCorrect: o.is_correct as boolean,
      }))
      .sort((a, b) => a.orderIndex - b.orderIndex),
  }))
}

/**
 * Create a question with its options.
 *
 * The exactly-one-correct constraint is DEFERRED, so the question and its
 * options can be written in the order that reads naturally without tripping an
 * intermediate state — the check lands at commit.
 */
export async function createQuestion(input: {
  versionId: string
  orderIndex: number
  textMd: string
  timeLimitMs: number
  explanationMd: string | null
  options: Array<{ textMd: string; isCorrect: boolean }>
}): Promise<string> {
  const questionId = uuidv7()
  assertOk(
    await supabase
      .from('questions')
      .insert({
        id: questionId,
        bank_version_id: input.versionId,
        order_index: input.orderIndex,
        text_md: input.textMd,
        time_limit_ms: input.timeLimitMs,
        explanation_md: input.explanationMd,
      })
      .select('id')
      .single(),
    'createQuestion',
  )

  const { error } = await supabase.from('question_options').insert(
    input.options.map((o, i) => ({
      id: uuidv7(),
      question_id: questionId,
      order_index: i,
      text_md: o.textMd,
      is_correct: o.isCorrect,
    })),
  )
  if (error) throw new Error(`createQuestion.options: ${error.message}`)

  return questionId
}

export async function updateQuestion(input: {
  questionId: string
  textMd: string
  timeLimitMs: number
  explanationMd: string | null
  options: Array<{ optionId?: string; textMd: string; isCorrect: boolean }>
}): Promise<void> {
  // One call, one transaction: the question, then its option set replaced
  // wholesale. Diffing options against their ids would save a few writes and buy
  // a class of bug where the correct flag lands on the wrong row. It has to be a
  // single transaction because the "exactly one correct" check is deferred to
  // commit — as separate requests, the delete committed a question with no
  // options and was refused, so no edit could ever be saved.
  const { data, error } = await supabase.rpc('update_question', {
    p_question_id: input.questionId,
    p_text_md: input.textMd,
    p_time_limit_ms: input.timeLimitMs,
    p_explanation_md: input.explanationMd,
    p_options: input.options.map((o) => ({ textMd: o.textMd, isCorrect: o.isCorrect })),
  })
  if (error) {
    if (/ERR_VERSION_IMMUTABLE/.test(error.message)) {
      throw new UserError(
        'This version is published and cannot be edited. Edit the current draft instead.',
        'ERR_VERSION_IMMUTABLE',
      )
    }
    throw new Error(`updateQuestion: ${error.message}`)
  }
  const result = data as { ok: boolean; error?: string }
  if (!result.ok) throw new Error(`updateQuestion: ${result.error ?? 'refused'}`)
}

export async function deleteQuestion(questionId: string): Promise<void> {
  const { error } = await supabase.from('questions').delete().eq('id', questionId)
  if (error) throw new Error(`deleteQuestion: ${error.message}`)
}

export async function reorderQuestions(
  ordered: Array<{ questionId: string; orderIndex: number }>,
): Promise<void> {
  // order_index is UNIQUE per version, so a direct swap collides. Park the rows
  // at negative indexes first, which no real row uses.
  for (const [i, q] of ordered.entries()) {
    const { error } = await supabase
      .from('questions')
      .update({ order_index: -(i + 1) })
      .eq('id', q.questionId)
    if (error) throw new Error(`reorderQuestions.park: ${error.message}`)
  }
  for (const q of ordered) {
    const { error } = await supabase
      .from('questions')
      .update({ order_index: q.orderIndex })
      .eq('id', q.questionId)
    if (error) throw new Error(`reorderQuestions.set: ${error.message}`)
  }
}

/**
 * Writes a whole spreadsheet into a draft, in one transaction: after the
 * draft's questions ('add'), or instead of them ('replace'). All or nothing —
 * the sheet has already been checked row by row (core/questionSheet.ts), and
 * the database checks the essentials again before anything lands.
 */
export async function importQuestions(input: {
  versionId: string
  mode: 'add' | 'replace'
  questions: ImportedQuestion[]
}): Promise<{ imported: number; replaced: number }> {
  const { data, error } = await supabase.rpc('import_questions', {
    p_version_id: input.versionId,
    p_mode: input.mode,
    p_questions: input.questions,
  })
  if (error) {
    const tagged = /ERR_IMPORT_INVALID: (.*)$/.exec(error.message)
    if (tagged) throw new UserError(`Nothing was imported: ${tagged[1]}.`, 'ERR_IMPORT_INVALID')
    throw new Error(`importQuestions: ${error.message}`)
  }
  const result = data as { ok: boolean; error?: string; imported?: number; replaced?: number }
  if (!result.ok) {
    throw new UserError(
      result.error === 'ERR_VERSION_IMMUTABLE'
        ? 'This version is published and cannot change. Switch to the draft and import there.'
        : result.error === 'ERR_NOT_FOUND'
          ? 'This bank is not available to your account.'
          : 'Nothing was imported. Check the file and try again.',
      result.error,
    )
  }
  return { imported: result.imported ?? 0, replaced: result.replaced ?? 0 }
}

export interface PublishResult {
  ok: boolean
  publishedVersionNo?: number
  questionCount?: number
  error?: string
  issues?: Array<{ code: string; detail: string; questionNumber?: number }>
  warning?: string
}

export async function publishBank(bankId: string): Promise<PublishResult> {
  const { data, error } = await supabase.functions.invoke('publish_bank', { body: { bankId } })

  if (error) {
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try {
        return (await context.json()) as PublishResult
      } catch {
        /* fall through to the transport error */
      }
    }
    throw new Error(`publishBank: ${error.message}`)
  }
  return data as PublishResult
}
