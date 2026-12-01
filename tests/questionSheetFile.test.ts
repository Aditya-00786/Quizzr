/**
 * The file layer under the question-bank import: real .xlsx and .csv files,
 * written the way the download buttons write them and read back the way an
 * upload reads them.
 */

import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { SHEET_COLUMNS, parseQuestionSheet, questionsToSheet } from '@core/questionSheet.ts'
import type { QuestionDraft } from '@core/types.ts'
import {
  readSheetFile,
  sheetToCsv,
  sheetToXlsx,
  SheetFileError,
} from '../src/ui/sheets/questionSheetFile.ts'

const questions: QuestionDraft[] = [
  {
    questionId: 'q1',
    orderIndex: 0,
    textMd: 'Solve\n\n$$T(n) = 2T(n/2) + n$$',
    timeLimitMs: 60_000,
    explanationMd: 'Master theorem, case 2: "balanced", so $\\Theta(n \\log n)$.',
    options: [
      { optionId: 'a', orderIndex: 0, textMd: '$\\Theta(n)$', isCorrect: false },
      { optionId: 'b', orderIndex: 1, textMd: '$\\Theta(n \\log n)$', isCorrect: true },
      { optionId: 'c', orderIndex: 2, textMd: 'One, two, three', isCorrect: false },
    ],
  },
  {
    questionId: 'q2',
    orderIndex: 1,
    textMd: 'Café or naïve?',
    timeLimitMs: 20_000,
    explanationMd: null,
    options: [
      { optionId: 'd', orderIndex: 0, textMd: 'Café', isCorrect: true },
      { optionId: 'e', orderIndex: 1, textMd: 'naïve', isCorrect: false },
    ],
  },
]

const expected = [
  {
    textMd: 'Solve\n\n$$T(n) = 2T(n/2) + n$$',
    options: [
      { textMd: '$\\Theta(n)$', isCorrect: false },
      { textMd: '$\\Theta(n \\log n)$', isCorrect: true },
      { textMd: 'One, two, three', isCorrect: false },
    ],
    timeLimitMs: 60_000,
    explanationMd: 'Master theorem, case 2: "balanced", so $\\Theta(n \\log n)$.',
  },
  {
    textMd: 'Café or naïve?',
    options: [
      { textMd: 'Café', isCorrect: true },
      { textMd: 'naïve', isCorrect: false },
    ],
    timeLimitMs: 20_000,
    explanationMd: null,
  },
]

async function asFile(blob: Blob, name: string): Promise<File> {
  return new File([await blob.arrayBuffer()], name)
}

describe('Excel', () => {
  it('round-trips: downloaded questions import back exactly, maths, quotes and accents intact', async () => {
    const file = await asFile(await sheetToXlsx(questionsToSheet(questions)), 'bank.xlsx')
    const parsed = parseQuestionSheet(await readSheetFile(file))
    expect(parsed.ok).toBe(true)
    expect(parsed.questions).toEqual(expected)
  })

  it('writes a template that is only the header, frozen, with a dropdown for Correct and a rule on Time', async () => {
    const blob = await sheetToXlsx([[...SHEET_COLUMNS]])
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await blob.arrayBuffer())
    const sheet = workbook.worksheets[0]!

    expect(sheet.name).toBe('Questions')
    expect(sheet.getRow(1).values).toEqual([undefined, ...SHEET_COLUMNS])
    expect(sheet.getRow(2).hasValues).toBe(false)
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })

    const correct = sheet.getCell('H2').dataValidation
    expect(correct).toMatchObject({ type: 'list', formulae: ['"A,B,C,D,E,F"'] })
    const time = sheet.getCell('I2').dataValidation
    expect(time).toMatchObject({ type: 'whole', operator: 'between', formulae: [5, 300] })

    const parsed = parseQuestionSheet(await readSheetFile(await asFile(blob, 'template.xlsx')))
    expect(parsed.fileIssues).toEqual(['There are no questions under the header row.'])
  })

  it('reads cells as the teacher sees them: formula results, rich text, numbers', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Anything')
    sheet.addRow([...SHEET_COLUMNS])
    sheet.addRow([
      { richText: [{ text: 'Rich ' }, { text: 'text', font: { bold: true } }] },
      { formula: '"Yes"', result: 'Yes' },
      'No',
      '',
      '',
      '',
      '',
      'A',
      45,
      '',
    ])
    const buffer = await workbook.xlsx.writeBuffer()
    const parsed = parseQuestionSheet(await readSheetFile(new File([buffer], 'mine.xlsx')))
    expect(parsed.ok).toBe(true)
    expect(parsed.questions[0]).toEqual({
      textMd: 'Rich text',
      options: [
        { textMd: 'Yes', isCorrect: true },
        { textMd: 'No', isCorrect: false },
      ],
      timeLimitMs: 45_000,
      explanationMd: null,
    })
  })

  it('keeps spreadsheet row numbers across blank rows', async () => {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet('Questions')
    sheet.addRow([...SHEET_COLUMNS])
    sheet.addRow(['Fine', 'x', 'y', '', '', '', '', 'A', 30])
    sheet.addRow([])
    sheet.addRow(['Broken', 'x', 'y', '', '', '', '', 'A', ''])
    const buffer = await workbook.xlsx.writeBuffer()
    const parsed = parseQuestionSheet(await readSheetFile(new File([buffer], 'gaps.xlsx')))
    expect(parsed.ok).toBe(false)
    expect(parsed.rows.map((r) => [r.row, r.issues.length])).toEqual([
      [2, 0],
      [4, 1],
    ])
  })
})

describe('CSV', () => {
  it('round-trips through a UTF-8 file with a BOM, quoting commas, quotes and line breaks', async () => {
    const blob = sheetToCsv(questionsToSheet(questions))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])

    const parsed = parseQuestionSheet(await readSheetFile(await asFile(blob, 'bank.csv')))
    expect(parsed.ok).toBe(true)
    expect(parsed.questions).toEqual(expected)
  })
})

describe('other files', () => {
  it('turns away the old .xls format with how to fix it', async () => {
    await expect(readSheetFile(new File(['x'], 'old.xls'))).rejects.toThrow(/Save As → Excel Workbook \(\.xlsx\)/)
  })

  it('turns away anything that is not .xlsx or .csv', async () => {
    await expect(readSheetFile(new File(['x'], 'notes.txt'))).rejects.toBeInstanceOf(SheetFileError)
  })

  it('says so when an .xlsx file is not really one', async () => {
    await expect(readSheetFile(new File(['not a zip'], 'fake.xlsx'))).rejects.toThrow(
      /could not be opened as an Excel workbook/,
    )
  })
})
