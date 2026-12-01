/**
 * Question banks as spreadsheets: reading a teacher's sheet into questions, and
 * writing questions back out in the same shape.
 *
 * Most staff will write a bank in Excel, not in the editor, so the sheet is the
 * main authoring path and its errors have to be precise enough to fix without
 * help: the row and column, and what to change. Nothing here touches a file —
 * the UI turns .xlsx and .csv into a grid of cells first — so Excel and CSV share
 * every rule, and every rule is testable.
 *
 *   Question | Option A | Option B | Option C … F | Correct | Time (seconds) | Explanation
 *
 * One question per row. Options fill from A without gaps; Correct is the letter
 * of the right one; Time is required, because each question's time is set by
 * its author; Explanation is optional and is only ever shown once the answer is
 * out.
 *
 * All or nothing: a sheet with any problem imports nothing, so a "replace" can
 * never leave a bank half-rewritten.
 */

import type { QuestionDraft } from './types.ts'
import { MAX_OPTIONS, MAX_TIME_LIMIT_MS, MIN_OPTIONS, MIN_TIME_LIMIT_MS } from './validation.ts'

export const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const
export const TIME_COLUMN = 'Time (seconds)'

/** The header row, in the order the template and exports use. */
export const SHEET_COLUMNS: readonly string[] = [
  'Question',
  ...OPTION_LETTERS.map((letter) => `Option ${letter}`),
  'Correct',
  TIME_COLUMN,
  'Explanation',
]

/** A bank this size is already a semester; past it, something has gone wrong. */
export const MAX_IMPORT_QUESTIONS = 500

export type Cell = string | number | boolean | null | undefined

type Field = 'question' | `option${0 | 1 | 2 | 3 | 4 | 5}` | 'correct' | 'time' | 'explanation'

const REQUIRED: readonly Field[] = ['question', 'option0', 'option1', 'correct', 'time']

/** Header names a teacher might reasonably type, lower-cased and squeezed. */
const HEADER_ALIASES: Record<string, Field> = {
  question: 'question',
  'question text': 'question',
  correct: 'correct',
  'correct option': 'correct',
  'correct answer': 'correct',
  answer: 'correct',
  time: 'time',
  'time (seconds)': 'time',
  'time (s)': 'time',
  'time in seconds': 'time',
  'time for question': 'time',
  seconds: 'time',
  explanation: 'explanation',
}
OPTION_LETTERS.forEach((letter, i) => {
  HEADER_ALIASES[`option ${letter.toLowerCase()}`] = `option${i}` as Field
})

const FIELD_LABEL: Record<Field, string> = {
  question: 'Question',
  option0: 'Option A',
  option1: 'Option B',
  option2: 'Option C',
  option3: 'Option D',
  option4: 'Option E',
  option5: 'Option F',
  correct: 'Correct',
  time: TIME_COLUMN,
  explanation: 'Explanation',
}

export interface ImportedQuestion {
  textMd: string
  options: Array<{ textMd: string; isCorrect: boolean }>
  timeLimitMs: number
  explanationMd: string | null
}

export interface SheetRow {
  /** The row number as the spreadsheet shows it; the header is row 1. */
  row: number
  /** Null when the row has a problem. */
  question: ImportedQuestion | null
  /** Each one says what to change, naming the column. */
  issues: string[]
}

export interface SheetParse {
  /** True only when every row is valid and there is at least one. */
  ok: boolean
  /** Problems with the sheet as a whole: the header, its size. */
  fileIssues: string[]
  rows: SheetRow[]
  questions: ImportedQuestion[]
}

function text(cell: Cell): string {
  if (cell === null || cell === undefined) return ''
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE'
  return String(cell).replace(/\r\n?/g, '\n').trim()
}

function headerKey(cell: Cell): string {
  return text(cell).toLowerCase().replace(/\s+/g, ' ')
}

/** The spreadsheet's own column name for a 0-based index: 0 → A, 26 → AA. */
export function columnName(index: number): string {
  let name = ''
  let n = index + 1
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

function quoted(value: string): string {
  const short = value.length > 40 ? `${value.slice(0, 40)}…` : value
  return `"${short}"`
}

/** Seconds, as a teacher writes them: 45, "45", "45s", "45 seconds". */
function parseSeconds(cell: Cell): { ok: true; ms: number } | { ok: false; message: string } {
  const raw = text(cell)
  if (raw === '') {
    return {
      ok: false,
      message: `${TIME_COLUMN} is blank. Enter how many seconds this question stays open (${MIN_TIME_LIMIT_MS / 1000}–${MAX_TIME_LIMIT_MS / 1000}).`,
    }
  }
  const match = /^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)?$/i.exec(raw)
  const seconds = typeof cell === 'number' ? cell : match ? Number(match[1]) : NaN
  if (!Number.isFinite(seconds)) {
    return { ok: false, message: `${TIME_COLUMN} must be a number of seconds, not ${quoted(raw)}.` }
  }
  if (!Number.isInteger(seconds)) {
    return { ok: false, message: `${TIME_COLUMN} must be a whole number of seconds, not ${raw}.` }
  }
  if (seconds * 1000 < MIN_TIME_LIMIT_MS || seconds * 1000 > MAX_TIME_LIMIT_MS) {
    return {
      ok: false,
      message: `${TIME_COLUMN} is ${seconds}; it must be from ${MIN_TIME_LIMIT_MS / 1000} to ${MAX_TIME_LIMIT_MS / 1000}.`,
    }
  }
  return { ok: true, ms: seconds * 1000 }
}

/**
 * Reads a sheet. `grid` is its cells, row by row, header first — exactly as
 * an .xlsx or .csv reader yields them.
 */
export function parseQuestionSheet(grid: ReadonlyArray<ReadonlyArray<Cell>>): SheetParse {
  const fileIssues: string[] = []
  const header = grid[0] ?? []

  // ---- the header
  const columnOf = new Map<Field, number>()
  header.forEach((cell, index) => {
    const key = headerKey(cell)
    if (key === '') return
    const field = HEADER_ALIASES[key]
    if (!field) {
      fileIssues.push(
        `Column ${columnName(index)} is headed ${quoted(text(cell))}, which is not one of: ${SHEET_COLUMNS.join(', ')}.`,
      )
      return
    }
    if (columnOf.has(field)) {
      fileIssues.push(
        `${FIELD_LABEL[field]} appears twice, in columns ${columnName(columnOf.get(field)!)} and ${columnName(index)}.`,
      )
      return
    }
    columnOf.set(field, index)
  })

  if (header.every((cell) => text(cell) === '')) {
    return {
      ok: false,
      fileIssues: [`Row 1 must be the header row: ${SHEET_COLUMNS.join(', ')}.`],
      rows: [],
      questions: [],
    }
  }
  const missing = REQUIRED.filter((field) => !columnOf.has(field))
  if (missing.length > 0) {
    fileIssues.push(
      `The header row is missing ${missing.map((f) => FIELD_LABEL[f]).join(', ')}. Row 1 must name the columns.`,
    )
  }
  if (fileIssues.length > 0) return { ok: false, fileIssues, rows: [], questions: [] }

  const cellOf = (row: ReadonlyArray<Cell>, field: Field): Cell => {
    const index = columnOf.get(field)
    return index === undefined ? undefined : row[index]
  }

  // ---- the rows
  const rows: SheetRow[] = []
  grid.slice(1).forEach((cells, i) => {
    // A row with nothing in any known column is spacing, not a question.
    const used = [...columnOf.values()].some((index) => text(cells[index]) !== '')
    if (!used) return
    rows.push(parseRow(cells, i + 2, cellOf))
  })

  if (rows.length === 0) {
    fileIssues.push('There are no questions under the header row.')
  } else if (rows.length > MAX_IMPORT_QUESTIONS) {
    fileIssues.push(
      `The sheet has ${rows.length} questions; one import takes at most ${MAX_IMPORT_QUESTIONS}. Split it into two files.`,
    )
  }

  const questions = rows.flatMap((r) => (r.question ? [r.question] : []))
  return {
    ok: fileIssues.length === 0 && rows.every((r) => r.issues.length === 0),
    fileIssues,
    rows,
    questions,
  }
}

function parseRow(
  cells: ReadonlyArray<Cell>,
  row: number,
  cellOf: (row: ReadonlyArray<Cell>, field: Field) => Cell,
): SheetRow {
  const issues: string[] = []

  const textMd = text(cellOf(cells, 'question'))
  if (textMd === '') issues.push('Question is blank.')

  // Options fill from A. A blank before a filled one is almost always a value
  // typed into the wrong column, and guessing would mark the wrong answer.
  const optionTexts = OPTION_LETTERS.map((_, i) => text(cellOf(cells, `option${i}` as Field)))
  const lastFilled = optionTexts.reduce((last, value, i) => (value !== '' ? i : last), -1)
  const options = optionTexts.slice(0, lastFilled + 1)
  options.forEach((value, i) => {
    if (value === '') {
      issues.push(
        `Option ${OPTION_LETTERS[i]} is blank but Option ${OPTION_LETTERS[lastFilled]} is filled. Fill options from A without gaps.`,
      )
    }
  })
  if (options.length < MIN_OPTIONS) {
    issues.push(`Needs at least ${MIN_OPTIONS} options: fill Option A and Option B.`)
  }
  if (options.length > MAX_OPTIONS) {
    issues.push(`At most ${MAX_OPTIONS} options.`)
  }

  const seen = new Map<string, number>()
  options.forEach((value, i) => {
    if (value === '') return
    const key = value.toLowerCase().replace(/\s+/g, ' ')
    const first = seen.get(key)
    if (first !== undefined) {
      issues.push(`Option ${OPTION_LETTERS[first]} and Option ${OPTION_LETTERS[i]} are the same.`)
    } else {
      seen.set(key, i)
    }
  })

  // Correct: the letter, as typed or chosen from the template's dropdown.
  const correctRaw = text(cellOf(cells, 'correct'))
  const letterMatch = /^(?:option\s*)?([a-f])$/i.exec(correctRaw)
  let correctIndex = -1
  if (correctRaw === '') {
    issues.push('Correct is blank. Enter the letter of the right option (A–F).')
  } else if (!letterMatch) {
    issues.push(`Correct must be a letter A–F, not ${quoted(correctRaw)}.`)
  } else {
    correctIndex = OPTION_LETTERS.indexOf(letterMatch[1]!.toUpperCase() as (typeof OPTION_LETTERS)[number])
    if (correctIndex >= options.length || options[correctIndex] === '') {
      issues.push(`Correct is ${OPTION_LETTERS[correctIndex]}, but Option ${OPTION_LETTERS[correctIndex]} is blank.`)
    }
  }

  const time = parseSeconds(cellOf(cells, 'time'))
  if (!time.ok) issues.push(time.message)

  const explanation = text(cellOf(cells, 'explanation'))

  if (issues.length > 0 || !time.ok) return { row, question: null, issues }
  return {
    row,
    issues,
    question: {
      textMd,
      options: options.map((value, i) => ({ textMd: value, isCorrect: i === correctIndex })),
      timeLimitMs: time.ms,
      explanationMd: explanation === '' ? null : explanation,
    },
  }
}

/** Questions as sheet rows, header first, in the order given. */
export function questionsToSheet(questions: readonly QuestionDraft[]): Array<Array<string | number>> {
  const rows: Array<Array<string | number>> = [[...SHEET_COLUMNS]]
  for (const question of [...questions].sort((a, b) => a.orderIndex - b.orderIndex)) {
    const options = [...question.options].sort((a, b) => a.orderIndex - b.orderIndex)
    const correct = options.findIndex((o) => o.isCorrect)
    rows.push([
      question.textMd,
      ...OPTION_LETTERS.map((_, i) => options[i]?.textMd ?? ''),
      correct >= 0 ? OPTION_LETTERS[correct]! : '',
      Math.round(question.timeLimitMs / 1000),
      question.explanationMd ?? '',
    ])
  }
  return rows
}
