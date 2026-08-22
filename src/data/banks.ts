/**
 * Question banks and versions (PRD §9.2).
 *
 * Publishing goes through the publish_bank Edge Function so validation uses the
 * same core/ code as everything else. Everything here is draft-time editing,
 * which the database blocks outright once a version is published.
 */

import { assertOk, supabase } from './client.ts'
import { uuidv7 } from '../core/ids.ts'
import type { QuestionDraft } from '../core/types.ts'

export interface Bank {
  id: string
  courseId: string
  title: string
  defaultTimeLimitMs: number
  defaultBasePoints: number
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
        'id, course_id, title, default_time_limit_ms, default_base_points, speed_weight, latency_grace_ms, bank_versions(id, version_no, is_published)',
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
      defaultTimeLimitMs: r.default_time_limit_ms,
      defaultBasePoints: r.default_base_points,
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
  defaultTimeLimitMs?: number
  defaultBasePoints?: number
}): Promise<{ bankId: string; draftVersionId: string }> {
  const bankId = uuidv7()
  assertOk(
    await supabase
      .from('question_banks')
      .insert({
        id: bankId,
        course_id: input.courseId,
        title: input.title,
        default_time_limit_ms: input.defaultTimeLimitMs ?? 45000,
        default_base_points: input.defaultBasePoints ?? 1000,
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
        'id, order_index, text_md, time_limit_ms, base_points, question_options(id, order_index, text_md, is_correct)',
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
    basePoints: q.base_points,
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
  timeLimitMs: number | null
  basePoints: number | null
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
        base_points: input.basePoints,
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
  timeLimitMs: number | null
  basePoints: number | null
  options: Array<{ optionId?: string; textMd: string; isCorrect: boolean }>
}): Promise<void> {
  const updated = await supabase
    .from('questions')
    .update({
      text_md: input.textMd,
      time_limit_ms: input.timeLimitMs,
      base_points: input.basePoints,
    })
    .eq('id', input.questionId)
  if (updated.error) {
    if (/ERR_VERSION_IMMUTABLE/.test(updated.error.message)) {
      throw Object.assign(
        new Error('This version is published and cannot be edited. Edit the current draft instead.'),
        { code: 'ERR_VERSION_IMMUTABLE' },
      )
    }
    throw new Error(`updateQuestion: ${updated.error.message}`)
  }

  // Replace the option set wholesale. Diffing options against their ids would
  // save a few writes and buy a class of bug where the correct flag lands on the
  // wrong row; the deferred constraint makes the simple path safe.
  const removed = await supabase.from('question_options').delete().eq('question_id', input.questionId)
  if (removed.error) throw new Error(`updateQuestion.clearOptions: ${removed.error.message}`)

  const inserted = await supabase.from('question_options').insert(
    input.options.map((o, i) => ({
      id: uuidv7(),
      question_id: input.questionId,
      order_index: i,
      text_md: o.textMd,
      is_correct: o.isCorrect,
    })),
  )
  if (inserted.error) throw new Error(`updateQuestion.options: ${inserted.error.message}`)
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
