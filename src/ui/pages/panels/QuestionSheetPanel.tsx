/**
 * A question bank as a spreadsheet: download a blank template or the current
 * questions, and import a filled sheet into the draft.
 *
 * Most staff will write their questions in Excel, so this is the main way a
 * bank gets filled, and it follows the roster upload: choose a file, see every
 * row with what is wrong with it, then commit. Unlike the roster it is all or
 * nothing — one bad row and nothing imports — because a half-applied "replace"
 * would lose questions without saying so.
 *
 * Excel is the default everywhere; CSV is offered alongside it. Opening a CSV in
 * Excel can quietly change it (1/2 becomes a date, accents break), which is why
 * it is the second choice rather than the first.
 */

import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { importQuestions } from '@data/banks.ts'
import { exportFilename } from '@core/csv.ts'
import {
  MAX_IMPORT_QUESTIONS,
  OPTION_LETTERS,
  SHEET_COLUMNS,
  parseQuestionSheet,
  questionsToSheet,
  type SheetParse,
} from '@core/questionSheet.ts'
import type { QuestionDraft } from '@core/types.ts'
import { Badge, Button, Card, Notice, Table, cx } from '../../components/primitives.tsx'
import { MarkdownMath, findLatexErrors } from '../../components/MarkdownMath.tsx'
import { Icon } from '../../components/board.tsx'
import { describeError } from '../../errors.ts'
import { downloadSheet, readSheetFile, SheetFileError, type SheetFormat } from '../../sheets/questionSheetFile.ts'

type Mode = 'add' | 'replace'

/** KaTeX has the last word on maths, as in the editor: a formula that will not
    render is a row problem, so broken LaTeX never reaches a projector. */
function withLatexChecks(parse: SheetParse): SheetParse {
  const rows = parse.rows.map((row) => {
    if (!row.question) return row
    const q = row.question
    const issues = [
      ...findLatexErrors(q.textMd).map((e) => `LaTeX in Question will not render: ${e}`),
      ...q.options.flatMap((o, i) =>
        findLatexErrors(o.textMd).map((e) => `LaTeX in Option ${OPTION_LETTERS[i]} will not render: ${e}`),
      ),
      ...(q.explanationMd ? findLatexErrors(q.explanationMd) : []).map(
        (e) => `LaTeX in Explanation will not render: ${e}`,
      ),
    ]
    return issues.length > 0 ? { ...row, question: null, issues } : row
  })
  return {
    ...parse,
    rows,
    questions: rows.flatMap((r) => (r.question ? [r.question] : [])),
    ok: parse.ok && rows.every((r) => r.issues.length === 0),
  }
}

export function QuestionSheetPanel({
  versionId,
  versionNo,
  readOnly,
  questions,
  bank,
  onClose,
  onImported,
}: {
  versionId: string
  versionNo: number | null
  /** A published version: downloads only. */
  readOnly: boolean
  questions: readonly QuestionDraft[]
  bank: { title: string; courseCode: string | null } | undefined
  onClose: () => void
  onImported: () => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [reading, setReading] = useState(false)
  const [fileName, setFileName] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [parsed, setParsed] = useState<SheetParse | null>(null)
  const [mode, setMode] = useState<Mode>('add')
  const [downloading, setDownloading] = useState<string | null>(null)

  const existing = questions.length

  async function chooseFile(file: File) {
    // A new file starts a new import, after a finished one as much as a failed one.
    commit.reset()
    setFileError(null)
    setParsed(null)
    setFileName(file.name)
    setReading(true)
    try {
      setParsed(withLatexChecks(parseQuestionSheet(await readSheetFile(file))))
    } catch (e) {
      setFileError(
        e instanceof SheetFileError ? e.message : 'That file could not be read. Check it opens in Excel.',
      )
      if (!(e instanceof SheetFileError)) console.error(e)
    } finally {
      setReading(false)
    }
  }

  async function download(which: 'template' | 'questions', format: SheetFormat) {
    setDownloading(`${which}-${format}`)
    try {
      const parts =
        which === 'template'
          ? ['quizzr-question-template']
          : [bank?.courseCode ?? '', bank?.title ?? 'question-bank', versionNo === null ? '' : `v${versionNo}`]
      // Today's date where the teacher is, not in UTC: a sheet saved just after
      // midnight should not be named for yesterday.
      const today = new Date().toLocaleDateString('en-CA')
      const name = exportFilename(parts, today).replace(/\.csv$/, '')
      await downloadSheet(
        which === 'template' ? [[...SHEET_COLUMNS]] : questionsToSheet(questions),
        name,
        format,
      )
    } finally {
      setDownloading(null)
    }
  }

  const commit = useMutation({
    mutationFn: () =>
      importQuestions({ versionId, mode: existing === 0 ? 'add' : mode, questions: parsed!.questions }),
    onSuccess: onImported,
  })

  const ready = parsed?.ok === true
  const bad = parsed ? parsed.rows.filter((r) => r.issues.length > 0).length : 0
  const count = parsed?.questions.length ?? 0

  return (
    <Card
      title={readOnly ? 'Download as a spreadsheet' : 'Import from a spreadsheet'}
      description={
        <>
          One question per row: {SHEET_COLUMNS.slice(0, 3).join(', ')}, Option C–F if needed, Correct
          (the letter, A–F), Time (seconds, 5–300) and an optional Explanation, shown with the
          answers on the projector and the phones (a sentence or two fits). Markdown and LaTeX ($…$) work as in the
          editor.
        </>
      }
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
      className="mb-6"
    >
      <div className="space-y-5 p-5">
        {/* ---- downloads */}
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-[auto,1fr]">
          {!readOnly && (
            <>
              <dt className="font-bold">Blank template</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  busy={downloading === 'template-xlsx'}
                  onClick={() => void download('template', 'xlsx')}
                >
                  <Icon name="download" /> Excel
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  busy={downloading === 'template-csv'}
                  onClick={() => void download('template', 'csv')}
                >
                  CSV
                </Button>
              </dd>
            </>
          )}
          <dt className="font-bold">
            {existing === 0 ? 'This version' : `These ${existing} question${existing === 1 ? '' : 's'}`}
          </dt>
          <dd className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={existing === 0}
              busy={downloading === 'questions-xlsx'}
              onClick={() => void download('questions', 'xlsx')}
            >
              <Icon name="download" /> Excel
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={existing === 0}
              busy={downloading === 'questions-csv'}
              onClick={() => void download('questions', 'csv')}
            >
              CSV
            </Button>
            {existing === 0 && <span className="text-ink-faint">No questions yet</span>}
          </dd>
        </dl>

        {readOnly ? (
          <Notice tone="neutral">
            Published versions cannot change. To import, switch to the draft.
          </Notice>
        ) : (
          <>
            {/* ---- the file */}
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                const file = e.dataTransfer.files[0]
                if (file) void chooseFile(file)
              }}
              className={cx(
                'border-[3px] border-dashed px-6 py-8 text-center transition-colors duration-150',
                dragging ? 'border-action bg-action-wash' : 'border-ink',
              )}
            >
              <p className="text-sm text-ink-muted">
                {fileName ? (
                  <>
                    <span className="font-bold text-ink">{fileName}</span>
                    {reading ? ' · reading…' : ''}
                  </>
                ) : (
                  'Drop an Excel (.xlsx) or CSV file here'
                )}
              </p>
              <Button size="sm" className="mt-3" busy={reading} onClick={() => fileInput.current?.click()}>
                {fileName ? 'Choose a different file' : 'Choose file'}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  // Cleared, so choosing the same file again after fixing it
                  // still fires a change.
                  e.target.value = ''
                  if (file) void chooseFile(file)
                }}
              />
            </div>

            {fileError && (
              <Notice tone="bad" title="Could not read that file">
                {fileError}
              </Notice>
            )}

            {parsed && !commit.isSuccess && (
              <SheetPreview
                parsed={parsed}
                existing={existing}
                mode={mode}
                onMode={setMode}
                ready={ready}
                bad={bad}
                count={count}
              />
            )}

            {commit.error && <Notice tone="bad">{describeError(commit.error)}</Notice>}

            {parsed && ready && !commit.isSuccess && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant={existing > 0 && mode === 'replace' ? 'danger' : 'primary'}
                  busy={commit.isPending}
                  onClick={() => commit.mutate()}
                >
                  {existing > 0 && mode === 'replace'
                    ? `Replace ${existing} with ${count} question${count === 1 ? '' : 's'}`
                    : `Import ${count} question${count === 1 ? '' : 's'}`}
                </Button>
                <Button variant="ghost" onClick={onClose}>
                  Cancel
                </Button>
              </div>
            )}

            {commit.isSuccess && (
              <Notice tone="good" title={`Imported ${commit.data.imported} question${commit.data.imported === 1 ? '' : 's'}`}>
                {commit.data.replaced > 0
                  ? `They replaced the draft's ${commit.data.replaced} earlier question${commit.data.replaced === 1 ? '' : 's'}. `
                  : ''}
                Publish the version when it is ready, so a quiz can use it.
              </Notice>
            )}
          </>
        )}
      </div>
    </Card>
  )
}

function SheetPreview({
  parsed,
  existing,
  mode,
  onMode,
  ready,
  bad,
  count,
}: {
  parsed: SheetParse
  existing: number
  mode: Mode
  onMode: (mode: Mode) => void
  ready: boolean
  bad: number
  count: number
}) {
  if (parsed.fileIssues.length > 0) {
    return (
      <Notice tone="bad" title="This sheet cannot be imported">
        <ul className="space-y-1">
          {parsed.fileIssues.map((issue, i) => (
            <li key={i}>{issue}</li>
          ))}
        </ul>
        {parsed.fileIssues.some((i) => i.includes('header')) && (
          <p className="mt-2">Download the blank template to start from the right columns.</p>
        )}
      </Notice>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="good">
          <Icon name="check" /> {count} ready
        </Badge>
        {bad > 0 && (
          <Badge tone="bad">
            <Icon name="cross" /> {bad} with problems
          </Badge>
        )}
      </div>

      {!ready && (
        <Notice tone="bad" title="Nothing will be imported until every row is right">
          Fix the rows marked below in the spreadsheet, save it, and choose it again. The row numbers
          match the spreadsheet's.
        </Notice>
      )}

      <div className="max-h-[26rem] overflow-y-auto border-2 border-ink">
        <Table head={['Row', 'Question', 'Options', 'Correct', 'Time', '']}>
          {parsed.rows.map((row) => {
            const q = row.question
            const correct = q ? q.options.findIndex((o) => o.isCorrect) : -1
            return (
              <tr key={row.row} className={cx('data-row align-top', row.issues.length > 0 && 'bg-bad-wash')}>
                <td className="tabular px-4 py-2 text-xs text-ink-faint">{row.row}</td>
                <td className="max-w-[28rem] px-4 py-2">
                  {q ? (
                    <div className="line-clamp-2">
                      <MarkdownMath source={q.textMd} />
                    </div>
                  ) : (
                    <ul className="space-y-1 text-[13px] font-medium text-ink">
                      {row.issues.map((issue, i) => (
                        <li key={i} className="flex items-start gap-1.5">
                          <Icon name="cross" className="mt-0.5 shrink-0 text-bad" />
                          {issue}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="tabular px-4 py-2 text-sm">{q ? q.options.length : ''}</td>
                <td className="px-4 py-2 text-sm font-bold">{correct >= 0 ? OPTION_LETTERS[correct] : ''}</td>
                <td className="tabular whitespace-nowrap px-4 py-2 text-sm">{q ? `${q.timeLimitMs / 1000} s` : ''}</td>
                <td className="px-4 py-2 text-xs text-ink-muted">{q?.explanationMd ? 'Explanation' : ''}</td>
              </tr>
            )
          })}
        </Table>
      </div>
      {parsed.rows.length >= MAX_IMPORT_QUESTIONS && (
        <p className="text-xs text-ink-faint">One import takes up to {MAX_IMPORT_QUESTIONS} questions.</p>
      )}

      {ready && existing > 0 && (
        <fieldset className="space-y-2">
          <legend className="field-label">This draft already has {existing} question{existing === 1 ? '' : 's'}</legend>
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="radio"
              name="import-mode"
              className="mt-1"
              checked={mode === 'add'}
              onChange={() => onMode('add')}
            />
            <span>
              <span className="font-bold">Add</span> the {count} new question{count === 1 ? '' : 's'} after
              them
            </span>
          </label>
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="radio"
              name="import-mode"
              className="mt-1"
              checked={mode === 'replace'}
              onChange={() => onMode('replace')}
            />
            <span>
              <span className="font-bold">Replace</span> all {existing} with the sheet. Use this after
              downloading the current questions and editing them. Published versions are not affected.
            </span>
          </label>
        </fieldset>
      )}
    </div>
  )
}
