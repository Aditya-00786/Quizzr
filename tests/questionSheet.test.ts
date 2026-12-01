/**
 * Reading a question bank from a spreadsheet, and writing one back out.
 *
 * The sheet is the main way teachers author banks, so every error must name the
 * row and column and say what to change, and a sheet with any error imports
 * nothing.
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_IMPORT_QUESTIONS,
  SHEET_COLUMNS,
  columnName,
  parseQuestionSheet,
  questionsToSheet,
  type Cell,
} from '@core/questionSheet.ts'
import type { QuestionDraft } from '@core/types.ts'

const HEADER = [...SHEET_COLUMNS]

/** A row in template order: Question, A–F, Correct, Time, Explanation. */
function row(
  question: Cell,
  options: Cell[],
  correct: Cell,
  time: Cell,
  explanation: Cell = '',
): Cell[] {
  const six = [...options, '', '', '', '', '', ''].slice(0, 6)
  return [question, ...six, correct, time, explanation]
}

describe('parseQuestionSheet: a good sheet', () => {
  it('reads every column, with times in milliseconds and blank explanations as null', () => {
    const parsed = parseQuestionSheet([
      HEADER,
      row('What is $2+2$?', ['3', '4', '5'], 'B', 30, 'Two and two make four.'),
      row('Pick the prime', ['4', '6', '7', '9'], 'c', '45', ''),
    ])
    expect(parsed.ok).toBe(true)
    expect(parsed.fileIssues).toEqual([])
    expect(parsed.questions).toEqual([
      {
        textMd: 'What is $2+2$?',
        options: [
          { textMd: '3', isCorrect: false },
          { textMd: '4', isCorrect: true },
          { textMd: '5', isCorrect: false },
        ],
        timeLimitMs: 30_000,
        explanationMd: 'Two and two make four.',
      },
      {
        textMd: 'Pick the prime',
        options: [
          { textMd: '4', isCorrect: false },
          { textMd: '6', isCorrect: false },
          { textMd: '7', isCorrect: true },
          { textMd: '9', isCorrect: false },
        ],
        timeLimitMs: 45_000,
        explanationMd: null,
      },
    ])
    expect(parsed.rows.map((r) => r.row)).toEqual([2, 3])
  })

  it('takes the header in any order, any case, and the names teachers use', () => {
    const parsed = parseQuestionSheet([
      ['time for question', 'QUESTION', 'Correct Option', 'option b', 'Option A', ' Explanation '],
      [60, 'Is water wet?', 'A', 'No', 'Yes', ''],
    ])
    expect(parsed.ok).toBe(true)
    expect(parsed.questions[0]).toMatchObject({
      textMd: 'Is water wet?',
      options: [
        { textMd: 'Yes', isCorrect: true },
        { textMd: 'No', isCorrect: false },
      ],
      timeLimitMs: 60_000,
    })
  })

  it('accepts times written as 45s or 45 seconds, and "Option B" as the answer', () => {
    const parsed = parseQuestionSheet([
      HEADER,
      row('Q1', ['x', 'y'], 'Option B', '45s'),
      row('Q2', ['x', 'y'], 'a', '90 seconds'),
    ])
    expect(parsed.ok).toBe(true)
    expect(parsed.questions.map((q) => q.timeLimitMs)).toEqual([45_000, 90_000])
  })

  it('skips blank rows but keeps the spreadsheet row numbers', () => {
    const parsed = parseQuestionSheet([
      HEADER,
      row('Q1', ['x', 'y'], 'A', 30),
      [],
      row('', [], '', ''),
      row('Q2', ['x', 'y'], 'A', 30),
    ])
    expect(parsed.ok).toBe(true)
    expect(parsed.rows.map((r) => r.row)).toEqual([2, 5])
  })

  it('keeps LaTeX and line breaks inside a cell as written', () => {
    const parsed = parseQuestionSheet([
      HEADER,
      row('Evaluate\r\n$\\int_0^1 x^2\\,dx$', ['$\\frac{1}{3}$', '$1$'], 'A', 60),
    ])
    expect(parsed.questions[0]?.textMd).toBe('Evaluate\n$\\int_0^1 x^2\\,dx$')
  })
})

describe('parseQuestionSheet: problems name the row, the column and the fix', () => {
  const issuesFor = (r: Cell[]) => {
    const parsed = parseQuestionSheet([HEADER, r])
    expect(parsed.ok).toBe(false)
    return parsed.rows[0]?.issues ?? []
  }

  it('a blank question', () => {
    expect(issuesFor(row('', ['x', 'y'], 'A', 30))).toEqual(['Question is blank.'])
  })

  it('a gap in the options', () => {
    expect(issuesFor(row('Q', ['x', 'y', '', 'z'], 'A', 30))).toEqual([
      'Option C is blank but Option D is filled. Fill options from A without gaps.',
    ])
  })

  it('fewer than two options', () => {
    expect(issuesFor(row('Q', ['x'], 'A', 30))).toEqual([
      'Needs at least 2 options: fill Option A and Option B.',
    ])
  })

  it('the same option twice', () => {
    expect(issuesFor(row('Q', ['Paris', 'Rome', ' paris '], 'A', 30))).toEqual([
      'Option A and Option C are the same.',
    ])
  })

  it('a missing, malformed or out-of-range answer', () => {
    expect(issuesFor(row('Q', ['x', 'y'], '', 30))).toEqual([
      'Correct is blank. Enter the letter of the right option (A–F).',
    ])
    expect(issuesFor(row('Q', ['x', 'y'], 'y', 30))).toEqual([
      'Correct must be a letter A–F, not "y".',
    ])
    expect(issuesFor(row('Q', ['x', 'y'], 'D', 30))).toEqual([
      'Correct is D, but Option D is blank.',
    ])
  })

  it('a blank, malformed or out-of-range time', () => {
    expect(issuesFor(row('Q', ['x', 'y'], 'A', ''))).toEqual([
      'Time (seconds) is blank. Enter how many seconds this question stays open (5–300).',
    ])
    expect(issuesFor(row('Q', ['x', 'y'], 'A', '1:30'))).toEqual([
      'Time (seconds) must be a number of seconds, not "1:30".',
    ])
    expect(issuesFor(row('Q', ['x', 'y'], 'A', 30.5))).toEqual([
      'Time (seconds) must be a whole number of seconds, not 30.5.',
    ])
    expect(issuesFor(row('Q', ['x', 'y'], 'A', 3))).toEqual([
      'Time (seconds) is 3; it must be from 5 to 300.',
    ])
    expect(issuesFor(row('Q', ['x', 'y'], 'A', 301))).toEqual([
      'Time (seconds) is 301; it must be from 5 to 300.',
    ])
  })

  it('collects every problem on a row, and imports nothing when any row is bad', () => {
    const parsed = parseQuestionSheet([
      HEADER,
      row('Fine', ['x', 'y'], 'A', 30),
      row('', ['x'], 'C', ''),
    ])
    expect(parsed.ok).toBe(false)
    expect(parsed.rows[0]?.issues).toEqual([])
    expect(parsed.rows[1]).toMatchObject({ row: 3, question: null })
    expect(parsed.rows[1]?.issues).toHaveLength(4)
  })
})

describe('parseQuestionSheet: the sheet as a whole', () => {
  it('an empty first row is not a header', () => {
    expect(parseQuestionSheet([[], row('Q', ['x', 'y'], 'A', 30)]).fileIssues).toEqual([
      `Row 1 must be the header row: ${SHEET_COLUMNS.join(', ')}.`,
    ])
  })

  it('a missing required column', () => {
    const parsed = parseQuestionSheet([['Question', 'Option A', 'Option B', 'Correct']])
    expect(parsed.fileIssues).toEqual([
      'The header row is missing Time (seconds). Row 1 must name the columns.',
    ])
  })

  it('an unknown column, so a typo cannot silently drop an option', () => {
    const parsed = parseQuestionSheet([[...HEADER.slice(0, 3), 'Optoin C', ...HEADER.slice(4)]])
    expect(parsed.fileIssues).toEqual([
      `Column D is headed "Optoin C", which is not one of: ${SHEET_COLUMNS.join(', ')}.`,
    ])
  })

  it('a column given twice', () => {
    const parsed = parseQuestionSheet([['Question', 'Option A', 'Option B', 'Correct', 'Time', 'Answer']])
    expect(parsed.fileIssues).toEqual(['Correct appears twice, in columns D and F.'])
  })

  it('a header with nothing under it', () => {
    expect(parseQuestionSheet([HEADER]).fileIssues).toEqual([
      'There are no questions under the header row.',
    ])
  })

  it('too many questions for one import', () => {
    const rows = Array.from({ length: MAX_IMPORT_QUESTIONS + 1 }, (_, i) =>
      row(`Q${i}`, ['x', 'y'], 'A', 30),
    )
    expect(parseQuestionSheet([HEADER, ...rows]).fileIssues).toEqual([
      `The sheet has ${MAX_IMPORT_QUESTIONS + 1} questions; one import takes at most ${MAX_IMPORT_QUESTIONS}. Split it into two files.`,
    ])
  })
})

describe('questionsToSheet', () => {
  const questions: QuestionDraft[] = [
    {
      questionId: 'q2',
      orderIndex: 1,
      textMd: 'Second',
      timeLimitMs: 90_000,
      explanationMd: null,
      options: [
        { optionId: 'b', orderIndex: 1, textMd: 'Yes', isCorrect: true },
        { optionId: 'a', orderIndex: 0, textMd: 'No', isCorrect: false },
      ],
    },
    {
      questionId: 'q1',
      orderIndex: 0,
      textMd: 'First $x^2$',
      timeLimitMs: 30_000,
      explanationMd: 'Because.',
      options: [
        { optionId: 'c', orderIndex: 0, textMd: '1', isCorrect: false },
        { optionId: 'd', orderIndex: 1, textMd: '2', isCorrect: false },
        { optionId: 'e', orderIndex: 2, textMd: '3', isCorrect: true },
      ],
    },
  ]

  it('writes the header and one row per question, in bank order', () => {
    expect(questionsToSheet(questions)).toEqual([
      HEADER,
      ['First $x^2$', '1', '2', '3', '', '', '', 'C', 30, 'Because.'],
      ['Second', 'No', 'Yes', '', '', '', '', 'B', 90, ''],
    ])
  })

  it('round-trips: what is exported imports back as the same questions', () => {
    const parsed = parseQuestionSheet(questionsToSheet(questions))
    expect(parsed.ok).toBe(true)
    expect(parsed.questions).toEqual([
      {
        textMd: 'First $x^2$',
        options: [
          { textMd: '1', isCorrect: false },
          { textMd: '2', isCorrect: false },
          { textMd: '3', isCorrect: true },
        ],
        timeLimitMs: 30_000,
        explanationMd: 'Because.',
      },
      {
        textMd: 'Second',
        options: [
          { textMd: 'No', isCorrect: false },
          { textMd: 'Yes', isCorrect: true },
        ],
        timeLimitMs: 90_000,
        explanationMd: null,
      },
    ])
  })
})

describe('columnName', () => {
  it('names columns as the spreadsheet does', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(columnName)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA'])
  })
})
