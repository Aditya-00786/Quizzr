/**
 * Publish a bank version (PRD §9.2, §5.4, test 30).
 *
 * Publishing is an Edge Function rather than client code for two reasons:
 *
 *   1. Validation must be the SAME code that everything else uses. core/
 *      validateBankForPublish is imported verbatim here, so a bank cannot be
 *      published in a state the scorer does not understand.
 *   2. Publishing then clones the questions into a fresh draft version, which is
 *      many writes that must not half-happen in a browser tab that gets closed.
 *
 * TAs hold publish_bank deliberately (§3.1): authoring without it is hollow, and
 * content quality is protected by this validation, not by withholding the button.
 */

import {
  audit,
  fail,
  json,
  requireCapability,
  resolveCaller,
  CORS_HEADERS,
  type Caller,
} from '../_shared/context.ts'
import { validateBankForPublish } from '../../../src/core/validation.ts'
import type { QuestionDraft } from '../../../src/core/types.ts'
import { uuidv7 } from '../../../src/core/ids.ts'

interface Payload {
  bankId: string
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (request.method !== 'POST') return fail('ERR_METHOD', 'POST only', 405)

  const caller = await resolveCaller(request)
  if (caller instanceof Response) return caller

  let payload: Payload
  try {
    payload = await request.json()
  } catch {
    return fail('ERR_BAD_JSON', 'Body must be JSON')
  }
  if (!payload.bankId) return fail('ERR_MISSING', 'bankId is required')

  const bank = await caller.asService
    .from('question_banks')
    .select('id, course_id, title')
    .eq('id', payload.bankId)
    .single()
  if (bank.error) return fail('ERR_NO_BANK', bank.error.message, 404)

  const denied = await requireCapability(caller, bank.data.course_id, 'publish_bank')
  if (denied) return denied

  return await publish(caller, bank.data.id, bank.data.course_id, bank.data.title)
})

async function publish(
  caller: Caller,
  bankId: string,
  courseId: string,
  title: string,
): Promise<Response> {
  // The draft is the highest unpublished version.
  const draft = await caller.asService
    .from('bank_versions')
    .select('id, version_no')
    .eq('bank_id', bankId)
    .eq('is_published', false)
    .order('version_no', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (draft.error) return fail('ERR_QUERY', draft.error.message, 500)
  if (!draft.data) return fail('ERR_NO_DRAFT', 'This bank has no unpublished draft version')

  const questions = await caller.asService
    .from('questions')
    .select(
      'id, order_index, text_md, time_limit_ms, explanation_md, question_options(id, order_index, text_md, is_correct)',
    )
    .eq('bank_version_id', draft.data.id)
    .order('order_index')

  if (questions.error) return fail('ERR_QUERY', questions.error.message, 500)

  const drafts: QuestionDraft[] = (questions.data ?? []).map((q) => ({
    questionId: q.id as string,
    orderIndex: q.order_index as number,
    textMd: q.text_md as string,
    timeLimitMs: q.time_limit_ms as number,
    explanationMd: (q.explanation_md as string | null) ?? null,
    options: ((q.question_options ?? []) as Array<Record<string, unknown>>).map((o) => ({
      optionId: o.id as string,
      orderIndex: o.order_index as number,
      textMd: o.text_md as string,
      isCorrect: o.is_correct as boolean,
    })),
  }))

  // The one gate. §9.2: publish is blocked by <2 options, not exactly one
  // correct, empty text, a time outside 5–300 s, invalid LaTeX. LaTeX is checked in the editor, which
  // has KaTeX; core/ stays vendor-free.
  const validation = validateBankForPublish(drafts)
  if (!validation.publishable) {
    return json({ ok: false, error: 'ERR_NOT_PUBLISHABLE', issues: validation.issues }, 422)
  }

  const publishedAt = new Date().toISOString()
  const published = await caller.asService
    .from('bank_versions')
    .update({ is_published: true, published_at: publishedAt, published_by: caller.userId })
    .eq('id', draft.data.id)
  if (published.error) return fail('ERR_PUBLISH_FAILED', published.error.message, 500)

  // Clone into a new draft so authoring can continue without touching the
  // version a quiz may now bind to (§9.2: a quiz binds to a version, never the
  // mutable bank).
  const nextVersionId = uuidv7()
  const nextVersionNo = (draft.data.version_no as number) + 1

  const cloned = await caller.asService
    .from('bank_versions')
    .insert({ id: nextVersionId, bank_id: bankId, version_no: nextVersionNo, is_published: false })
  if (cloned.error) {
    return json(
      {
        ok: true,
        publishedVersionId: draft.data.id,
        publishedVersionNo: draft.data.version_no,
        warning: `Published, but the next draft could not be created: ${cloned.error.message}`,
      },
      200,
    )
  }

  for (const question of drafts) {
    const newQuestionId = uuidv7()
    const insertedQuestion = await caller.asService.from('questions').insert({
      id: newQuestionId,
      bank_version_id: nextVersionId,
      order_index: question.orderIndex,
      text_md: question.textMd,
      time_limit_ms: question.timeLimitMs,
      explanation_md: question.explanationMd,
    })
    if (insertedQuestion.error) {
      return fail('ERR_CLONE_FAILED', insertedQuestion.error.message, 500)
    }

    const options = question.options.map((o) => ({
      id: uuidv7(),
      question_id: newQuestionId,
      order_index: o.orderIndex,
      text_md: o.textMd,
      is_correct: o.isCorrect,
    }))
    const insertedOptions = await caller.asService.from('question_options').insert(options)
    if (insertedOptions.error) return fail('ERR_CLONE_FAILED', insertedOptions.error.message, 500)
  }

  await audit(caller, {
    action: 'bank.publish',
    courseId,
    payload: {
      bankId,
      title,
      publishedVersionId: draft.data.id,
      publishedVersionNo: draft.data.version_no,
      questionCount: drafts.length,
      nextDraftVersionNo: nextVersionNo,
    },
  })

  return json({
    ok: true,
    publishedVersionId: draft.data.id,
    publishedVersionNo: draft.data.version_no,
    nextDraftVersionId: nextVersionId,
    questionCount: drafts.length,
  })
}
