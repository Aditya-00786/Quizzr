/**
 * Publish-time validation (PRD §5.4, §9.2).
 *
 * TAs get the publish button (§3.1), so content quality is protected here
 * rather than by withholding it. A bank cannot be published in a state the
 * scorer does not understand (test 30).
 *
 * LaTeX validity is deliberately NOT checked here: it needs KaTeX, and core/ is
 * vendor-free. The UI runs KaTeX with throwOnError:false at the same gate and
 * merges its issues into this list.
 */

import type { QuestionDraft } from './types.ts'

export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 6
export const MIN_TIME_LIMIT_MS = 5_000
export const MAX_TIME_LIMIT_MS = 300_000
export const MIN_BASE_POINTS = 0
export const MAX_BASE_POINTS = 2_000

export type ValidationCode =
  | 'ERR_EMPTY_QUESTION_TEXT'
  | 'ERR_TOO_FEW_OPTIONS'
  | 'ERR_TOO_MANY_OPTIONS'
  | 'ERR_EMPTY_OPTION_TEXT'
  | 'ERR_NOT_EXACTLY_ONE_CORRECT'
  | 'ERR_TIME_LIMIT_OUT_OF_RANGE'
  | 'ERR_BASE_POINTS_OUT_OF_RANGE'
  | 'ERR_DUPLICATE_ORDER_INDEX'
  | 'ERR_EMPTY_BANK'

export interface ValidationIssue {
  code: ValidationCode
  questionId?: string
  /** 1-based, for a message an author can act on without counting. */
  questionNumber?: number
  detail: string
}

export function validateQuestion(
  question: QuestionDraft,
  questionNumber: number,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const at = { questionId: question.questionId, questionNumber }

  if (question.textMd.trim().length === 0) {
    issues.push({ ...at, code: 'ERR_EMPTY_QUESTION_TEXT', detail: 'Question text is empty' })
  }

  if (question.options.length < MIN_OPTIONS) {
    issues.push({
      ...at,
      code: 'ERR_TOO_FEW_OPTIONS',
      detail: `Needs at least ${MIN_OPTIONS} options, has ${question.options.length}`,
    })
  }

  if (question.options.length > MAX_OPTIONS) {
    issues.push({
      ...at,
      code: 'ERR_TOO_MANY_OPTIONS',
      detail: `At most ${MAX_OPTIONS} options, has ${question.options.length}`,
    })
  }

  for (const option of question.options) {
    if (option.textMd.trim().length === 0) {
      issues.push({ ...at, code: 'ERR_EMPTY_OPTION_TEXT', detail: 'An option has empty text' })
      break
    }
  }

  // §5.4 — single correct answer only, constraint-enforced. The schema shape
  // accommodates multi-correct if ever wanted, but the scorer does not.
  const correct = question.options.filter((o) => o.isCorrect).length
  if (correct !== 1) {
    issues.push({
      ...at,
      code: 'ERR_NOT_EXACTLY_ONE_CORRECT',
      detail: `Exactly one option must be correct, found ${correct}`,
    })
  }

  if (
    question.timeLimitMs !== null &&
    (question.timeLimitMs < MIN_TIME_LIMIT_MS || question.timeLimitMs > MAX_TIME_LIMIT_MS)
  ) {
    issues.push({
      ...at,
      code: 'ERR_TIME_LIMIT_OUT_OF_RANGE',
      detail: `Time limit must be ${MIN_TIME_LIMIT_MS / 1000}s–${MAX_TIME_LIMIT_MS / 1000}s`,
    })
  }

  if (
    question.basePoints !== null &&
    (question.basePoints < MIN_BASE_POINTS || question.basePoints > MAX_BASE_POINTS)
  ) {
    issues.push({
      ...at,
      code: 'ERR_BASE_POINTS_OUT_OF_RANGE',
      detail: `Base points must be ${MIN_BASE_POINTS}–${MAX_BASE_POINTS}`,
    })
  }

  const optionIndexes = new Set(question.options.map((o) => o.orderIndex))
  if (optionIndexes.size !== question.options.length) {
    issues.push({
      ...at,
      code: 'ERR_DUPLICATE_ORDER_INDEX',
      detail: 'Two options share an order index',
    })
  }

  return issues
}

export interface BankValidation {
  publishable: boolean
  issues: ValidationIssue[]
}

export function validateBankForPublish(questions: readonly QuestionDraft[]): BankValidation {
  const issues: ValidationIssue[] = []

  if (questions.length === 0) {
    issues.push({ code: 'ERR_EMPTY_BANK', detail: 'A bank version needs at least one question' })
  }

  const questionIndexes = new Set(questions.map((q) => q.orderIndex))
  if (questionIndexes.size !== questions.length) {
    issues.push({
      code: 'ERR_DUPLICATE_ORDER_INDEX',
      detail: 'Two questions share an order index',
    })
  }

  const ordered = [...questions].sort((a, b) => a.orderIndex - b.orderIndex)
  ordered.forEach((question, i) => {
    issues.push(...validateQuestion(question, i + 1))
  })

  return { publishable: issues.length === 0, issues }
}

/**
 * §9.3 pre-flight, per session: the section roster must be non-empty, the bank
 * must hold at least one question, and there must be no other live session for
 * that section.
 */
export interface PreflightInput {
  rosterCount: number
  questionCount: number
  hasOtherLiveSessionForSection: boolean
}

export type PreflightCode =
  | 'ERR_EMPTY_ROSTER'
  | 'ERR_EMPTY_BANK'
  | 'ERR_SECTION_ALREADY_LIVE'

export function preflightSession(input: PreflightInput): PreflightCode[] {
  const problems: PreflightCode[] = []
  if (input.rosterCount === 0) problems.push('ERR_EMPTY_ROSTER')
  if (input.questionCount === 0) problems.push('ERR_EMPTY_BANK')
  if (input.hasOtherLiveSessionForSection) problems.push('ERR_SECTION_ALREADY_LIVE')
  return problems
}
