/**
 * Question banks as files: .xlsx (the default) and .csv.
 *
 * Only this module knows ExcelJS. It is loaded on demand — when someone opens
 * the import panel or downloads a sheet — so the spreadsheet library never sits
 * in the bundle a phone downloads to answer a question. Every rule about what
 * a sheet must contain lives in core/questionSheet.ts; this file only turns a
 * file into a grid of cells and back.
 */

import Papa from 'papaparse'
import type { Workbook, CellValue } from 'exceljs'
import { SHEET_COLUMNS, TIME_COLUMN, type Cell } from '@core/questionSheet.ts'
import { toCsv } from '@core/csv.ts'
import { MAX_TIME_LIMIT_MS, MIN_TIME_LIMIT_MS } from '@core/validation.ts'

export type SheetFormat = 'xlsx' | 'csv'

/** The tab an exported or template workbook names; imports read the first tab. */
const SHEET_NAME = 'Questions'

/** Rows the template's dropdown and time rule cover. */
const VALIDATED_ROWS = 1000

async function loadExcelJs(): Promise<{ Workbook: new () => Workbook }> {
  const mod = await import('exceljs')
  // The package is a UMD bundle; depending on the build it arrives as the
  // namespace itself or under `default`.
  return ((mod as unknown as { default?: typeof mod }).default ?? mod) as unknown as {
    Workbook: new () => Workbook
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export class SheetFileError extends Error {}

/** A file's first sheet as rows of cells, header first, blank rows kept. */
export async function readSheetFile(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv')) return readCsv(file)
  if (name.endsWith('.xlsx')) return readXlsx(file)
  if (name.endsWith('.xls')) {
    throw new SheetFileError(
      'That is the old Excel format (.xls). In Excel, choose File → Save As → Excel Workbook (.xlsx), then upload that.',
    )
  }
  throw new SheetFileError('Upload an Excel workbook (.xlsx) or a CSV file (.csv).')
}

async function readCsv(file: File): Promise<Cell[][]> {
  const text = await file.text()
  // skipEmptyLines stays off, so row numbers match what the spreadsheet shows;
  // the parser in core skips blank rows itself.
  const parsed = Papa.parse<string[]>(text.replace(/^\ufeff/, ''), { skipEmptyLines: false })
  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    throw new SheetFileError('That CSV file could not be read.')
  }
  return parsed.data
}

async function readXlsx(file: File): Promise<Cell[][]> {
  const { Workbook } = await loadExcelJs()
  const workbook = new Workbook()
  try {
    await workbook.xlsx.load(await file.arrayBuffer())
  } catch {
    throw new SheetFileError(
      'That file could not be opened as an Excel workbook. Save it from Excel as .xlsx and try again.',
    )
  }
  const sheet = workbook.worksheets[0]
  if (!sheet) throw new SheetFileError('That workbook has no sheets.')

  const rows: Cell[][] = []
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r)
    const cells: Cell[] = []
    for (let c = 1; c <= Math.max(row.cellCount, SHEET_COLUMNS.length); c++) {
      cells.push(plainValue(row.getCell(c).value))
    }
    rows.push(cells)
  }
  return rows
}

/**
 * What a cell shows, as text or a number. Formulas give their result, rich
 * text its characters, links their label — what the teacher sees, not how
 * Excel stores it.
 */
function plainValue(value: CellValue): Cell {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (value instanceof Date) {
    // A time typed as 0:45 arrives as a date on Excel's epoch; show it as the
    // teacher typed it, so the error about it is recognisable.
    return value.getUTCFullYear() <= 1900
      ? value.toISOString().slice(11, 19)
      : value.toISOString().slice(0, 10)
  }
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((part) => part.text).join('')
    if ('result' in value) return plainValue((value.result ?? null) as CellValue)
    if ('text' in value && typeof value.text === 'string') return value.text
    if ('error' in value) return String(value.error)
  }
  return String(value)
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Downloads rows (header first) as the chosen format. */
export async function downloadSheet(
  rows: Array<Array<string | number>>,
  filename: string,
  format: SheetFormat,
): Promise<void> {
  if (format === 'csv') {
    saveBlob(sheetToCsv(rows), `${filename}.csv`)
    return
  }
  saveBlob(await sheetToXlsx(rows), `${filename}.xlsx`)
}

export function sheetToCsv(rows: Array<Array<string | number>>): Blob {
  const [header = [], ...body] = rows
  // The BOM makes Excel read the file as UTF-8, so accents and maths survive.
  return new Blob(['\ufeff' + toCsv(header.map(String), body)], {
    type: 'text/csv;charset=utf-8',
  })
}

export async function sheetToXlsx(rows: Array<Array<string | number>>): Promise<Blob> {
  const { Workbook } = await loadExcelJs()
  const workbook = new Workbook()
  workbook.creator = 'Quizzr'
  const sheet = workbook.addWorksheet(SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }],
  })

  sheet.columns = SHEET_COLUMNS.map((header) => ({
    header,
    width:
      header === 'Question' || header === 'Explanation'
        ? 60
        : header === TIME_COLUMN
          ? 16
          : header === 'Correct'
            ? 10
            : 24,
  }))
  sheet.addRows(rows.slice(1))

  const headerRow = sheet.getRow(1)
  headerRow.font = { bold: true }
  headerRow.border = { bottom: { style: 'medium' } }

  // Long questions wrap in their cell instead of running across the sheet.
  sheet.eachRow((row, number) => {
    if (number === 1) return
    row.alignment = { wrapText: true, vertical: 'top' }
  })

  // The template guards its own columns: Correct is a dropdown of A–F, and Time
  // refuses anything but a whole number in range, as the teacher types it.
  const correctColumn = SHEET_COLUMNS.indexOf('Correct') + 1
  const timeColumn = SHEET_COLUMNS.indexOf(TIME_COLUMN) + 1
  const lastRow = Math.max(VALIDATED_ROWS, rows.length + 200)
  for (let r = 2; r <= lastRow; r++) {
    sheet.getCell(r, correctColumn).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"A,B,C,D,E,F"'],
      showErrorMessage: true,
      errorTitle: 'Correct',
      error: 'Choose the letter of the right option, A to F.',
    }
    sheet.getCell(r, timeColumn).dataValidation = {
      type: 'whole',
      operator: 'between',
      allowBlank: true,
      formulae: [MIN_TIME_LIMIT_MS / 1000, MAX_TIME_LIMIT_MS / 1000],
      showErrorMessage: true,
      errorTitle: TIME_COLUMN,
      error: `A whole number of seconds from ${MIN_TIME_LIMIT_MS / 1000} to ${MAX_TIME_LIMIT_MS / 1000}.`,
    }
  }

  const buffer = await workbook.xlsx.writeBuffer()
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
