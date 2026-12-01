/**
 * Question bank builder (PRD §9.2).
 *
 * Split-pane Markdown + LaTeX with live KaTeX preview at phone AND projector
 * widths, because a question that fits a laptop editor can still overflow a
 * phone or be illegible at 15 metres — and you find that out during the lecture
 * otherwise.
 *
 * Each question carries its own time limit, set by its author — a harder one
 * gets longer — and an optional explanation, shown only once the answer is out.
 *
 * Most banks arrive as a spreadsheet (QuestionSheetPanel); this editor is for
 * the question that needs a fix, or a bank small enough to type in place.
 */

import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createQuestion,
  deleteQuestion,
  getBankCourseId,
  getBankSummary,
  listQuestions,
  listVersions,
  publishBank,
  reorderQuestions,
  updateQuestion,
} from '@data/banks.ts'
import {
  validateQuestion,
  MAX_OPTIONS,
  MAX_TIME_LIMIT_MS,
  MIN_OPTIONS,
  MIN_TIME_LIMIT_MS,
} from '@core/validation.ts'
import type { QuestionDraft } from '@core/types.ts'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
} from '../components/primitives.tsx'
import { MarkdownMath, findLatexErrors } from '../components/MarkdownMath.tsx'
import { AdminShell } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { NotAuthorised, RequireCourseCapability } from '../auth/RequireStaff.tsx'
import { Icon } from '../components/board.tsx'
import { describeError } from '../errors.ts'
import { QuestionSheetPanel } from './panels/QuestionSheetPanel.tsx'

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

/**
 * This route had no capability check at all. The bank's contents are protected
 * by RLS — including is_correct, which has no student-readable path (§3.7) — but
 * the editor shell rendered for anyone with the URL.
 */
export function BankEditor() {
  const { bankId = '' } = useParams()

  const owningCourse = useQuery({
    queryKey: ['bank-course', bankId],
    queryFn: () => getBankCourseId(bankId),
    retry: false,
  })

  if (owningCourse.isLoading) return <LoadingScreen />
  if (!owningCourse.data) {
    return <NotAuthorised detail="This question bank is not available to your account." />
  }

  return (
    <RequireCourseCapability courseId={owningCourse.data} capability="author_banks">
      <BankWorkspace bankId={bankId} />
    </RequireCourseCapability>
  )
}

function BankWorkspace({ bankId }: { bankId: string }) {
  const queryClient = useQueryClient()
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null)
  const [editing, setEditing] = useState<QuestionDraft | 'new' | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  const versions = useQuery({ queryKey: ['versions', bankId], queryFn: () => listVersions(bankId) })
  const summary = useQuery({ queryKey: ['bank-summary', bankId], queryFn: () => getBankSummary(bankId) })

  const versionId =
    selectedVersionId ?? versions.data?.find((v) => !v.isPublished)?.id ?? versions.data?.[0]?.id ?? null

  const questions = useQuery({
    queryKey: ['questions', versionId],
    queryFn: () => listQuestions(versionId!),
    enabled: versionId !== null,
  })

  const version = versions.data?.find((v) => v.id === versionId)
  const readOnly = version?.isPublished ?? false

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['questions', versionId] })
    void queryClient.invalidateQueries({ queryKey: ['versions', bankId] })
  }

  const remove = useMutation({ mutationFn: deleteQuestion, onSuccess: invalidate })
  const reorder = useMutation({ mutationFn: reorderQuestions, onSuccess: invalidate })
  const publish = useMutation({
    mutationFn: () => publishBank(bankId),
    onSuccess: () => {
      setSelectedVersionId(null)
      invalidate()
    },
  })

  if (versions.isLoading) {
    return (
      <AdminShell>
        <LoadingScreen />
      </AdminShell>
    )
  }

  const list = questions.data ?? []

  return (
    <AdminShell>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link to="/admin" className="text-xs text-ink-muted hover:underline">
            <Icon name="arrowLeft" /> Courses
          </Link>
          <h1 className="display mt-3 text-[40px] sm:text-[52px]">Question bank</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {list.length} question{list.length === 1 ? '' : 's'}
            {readOnly && ' · this version is published and read-only'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => {
              setEditing(null)
              setSheetOpen((open) => !open)
            }}
            aria-expanded={sheetOpen}
          >
            <Icon name={readOnly ? 'download' : 'upload'} />
            {readOnly ? 'Download' : 'Import / download'}
          </Button>
          <Select
            value={versionId ?? ''}
            onChange={(e) => setSelectedVersionId(e.target.value)}
            className="h-9 w-auto py-1 text-sm"
            aria-label="Version"
          >
            {(versions.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                v{v.versionNo} {v.isPublished ? '(published)' : '(draft)'}
              </option>
            ))}
          </Select>
          {!readOnly && (
            <Button
              variant="primary"
              busy={publish.isPending}
              disabled={list.length === 0}
              onClick={() => publish.mutate()}
            >
              Publish version
            </Button>
          )}
        </div>
      </div>

      {publish.data && !publish.data.ok && (
        <Notice tone="bad" title="Cannot publish yet" className="mb-4">
          <ul className="mt-1 space-y-1">
            {(publish.data.issues ?? []).map((issue, i) => (
              <li key={i}>
                {issue.questionNumber ? `Question ${issue.questionNumber}: ` : ''}
                {issue.detail}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {publish.data?.ok && (
        <Notice tone="good" title={`Published v${publish.data.publishedVersionNo}`} className="mb-4">
          Frozen, and a new draft was opened for further editing.
        </Notice>
      )}

      {readOnly && (
        <Notice tone="neutral" title="Published versions are immutable" className="mb-4">
          This is enforced by the database, not just this screen — so a quiz bound to this version
          cannot change under it. Switch to the draft to make edits.
        </Notice>
      )}

      {sheetOpen && versionId && (
        <QuestionSheetPanel
          versionId={versionId}
          versionNo={version?.versionNo ?? null}
          readOnly={readOnly}
          questions={list}
          bank={summary.data}
          onClose={() => setSheetOpen(false)}
          onImported={invalidate}
        />
      )}

      <div className="space-y-3">
        {list.length === 0 && !editing && !sheetOpen && (
          <Card>
            <EmptyState
              title="No questions yet"
              action={
                !readOnly ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="primary" onClick={() => setSheetOpen(true)}>
                      <Icon name="upload" /> Import a spreadsheet
                    </Button>
                    <Button onClick={() => setEditing('new')}>Add a question here</Button>
                  </div>
                ) : undefined
              }
            >
              Write the bank in Excel, one question per row, and import it, or add questions one at a
              time. Markdown and LaTeX are supported. Wrap maths in <code>$…$</code>.
            </EmptyState>
          </Card>
        )}

        {list.map((question, index) => (
          <QuestionRow
            key={question.questionId}
            question={question}
            index={index}
            total={list.length}
            readOnly={readOnly}
            onEdit={() => {
              setSheetOpen(false)
              setEditing(question)
            }}
            onDelete={() => remove.mutate(question.questionId)}
            onMove={(direction) => {
              const next = [...list]
              const target = index + direction
              if (target < 0 || target >= next.length) return
              const a = next[index]!
              const b = next[target]!
              next[index] = b
              next[target] = a
              reorder.mutate(
                next.map((q, i) => ({ questionId: q.questionId, orderIndex: i })),
              )
            }}
          />
        ))}

        {!readOnly && list.length > 0 && !editing && (
          <Button
            onClick={() => {
              setSheetOpen(false)
              setEditing('new')
            }}
          >
            Add question
          </Button>
        )}
      </div>

      {editing && versionId && (
        <QuestionEditor
          versionId={versionId}
          question={editing === 'new' ? null : editing}
          nextIndex={list.length}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            invalidate()
          }}
        />
      )}
    </AdminShell>
  )
}

function QuestionRow({
  question,
  index,
  total,
  readOnly,
  onEdit,
  onDelete,
  onMove,
}: {
  question: QuestionDraft
  index: number
  total: number
  readOnly: boolean
  onEdit: () => void
  onDelete: () => void
  onMove: (direction: -1 | 1) => void
}) {
  const issues = validateQuestion(question, index + 1)
  const latexErrors = [
    ...findLatexErrors(question.textMd),
    ...question.options.flatMap((o) => findLatexErrors(o.textMd)),
  ]

  return (
    <Card>
      <div className="flex items-start gap-4 p-5">
        <span className="tabular mt-0.5 w-6 shrink-0 text-sm font-medium text-ink-faint">
          {index + 1}
        </span>

        <div className="min-w-0 flex-1">
          <div className="text-[15px]">
            <MarkdownMath source={question.textMd} block />
          </div>

          <ul className="mt-3 space-y-1.5">
            {question.options.map((option, i) => (
              <li key={option.optionId} className="flex items-start gap-2 text-sm">
                {/* Letter plus a mark, never colour alone (§13). */}
                <span
                  className={[
                    'mt-px flex h-5 w-5 shrink-0 items-center justify-center border text-xs font-medium',
                    option.isCorrect
                      ? 'border-good bg-good-wash text-good'
                      : 'border-line text-ink-faint',
                  ].join(' ')}
                >
                  {OPTION_LETTERS[i]}
                </span>
                <span className={option.isCorrect ? 'font-medium' : 'text-ink-muted'}>
                  <MarkdownMath source={option.textMd} />
                  {option.isCorrect && <Icon name="check" className="ml-1.5 text-good" aria-label="Correct" />}
                </span>
              </li>
            ))}
          </ul>

          {question.explanationMd && (
            <div className="mt-3 border-l-[3px] border-ink pl-3 text-sm text-ink-muted">
              <span className="board-label mr-2">Explanation</span>
              <MarkdownMath source={question.explanationMd} />
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-faint">
            <Badge tone="neutral">{question.timeLimitMs / 1000} s</Badge>
            {issues.length > 0 && (
              <Badge tone="bad">
                {issues.length} issue{issues.length === 1 ? '' : 's'}
              </Badge>
            )}
            {latexErrors.length > 0 && <Badge tone="warn">LaTeX error</Badge>}
          </div>

          {issues.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-bad">
              {issues.map((issue, i) => (
                <li key={i} className="flex items-start gap-1.5"><Icon name="cross" className="mt-0.5" /> {issue.detail}</li>
              ))}
            </ul>
          )}
        </div>

        {!readOnly && (
          <div className="flex shrink-0 flex-col gap-1">
            <Button size="sm" variant="ghost" onClick={onEdit}>
              Edit
            </Button>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={index === 0}
                onClick={() => onMove(-1)}
                aria-label="Move up"
              >
                <Icon name="arrowUp" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={index === total - 1}
                onClick={() => onMove(1)}
                aria-label="Move down"
              >
                <Icon name="arrowDown" />
              </Button>
            </div>
            <Button size="sm" variant="ghost" onClick={onDelete}>
              Delete
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}

interface OptionDraftState {
  optionId?: string
  textMd: string
  isCorrect: boolean
}

function QuestionEditor({
  versionId,
  question,
  nextIndex,
  onClose,
  onSaved,
}: {
  versionId: string
  question: QuestionDraft | null
  nextIndex: number
  onClose: () => void
  onSaved: () => void
}) {
  const [textMd, setTextMd] = useState(question?.textMd ?? '')
  // Seconds, as typed. A new question starts at 30 so the field is never blank.
  const [timeS, setTimeS] = useState(String((question?.timeLimitMs ?? 30_000) / 1000))
  const [explanationMd, setExplanationMd] = useState(question?.explanationMd ?? '')
  const [options, setOptions] = useState<OptionDraftState[]>(
    question?.options.map((o) => ({ optionId: o.optionId, textMd: o.textMd, isCorrect: o.isCorrect })) ??
      [
        { textMd: '', isCorrect: true },
        { textMd: '', isCorrect: false },
      ],
  )

  useEffect(() => {
    // Escape closes, which matters when the editor is the only thing on screen.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const draft: QuestionDraft = useMemo(
    () => ({
      questionId: question?.questionId ?? 'draft',
      orderIndex: question?.orderIndex ?? nextIndex,
      textMd,
      timeLimitMs: timeS.trim() === '' ? Number.NaN : Number(timeS) * 1000,
      explanationMd: explanationMd.trim() === '' ? null : explanationMd.trim(),
      options: options.map((o, i) => ({
        optionId: o.optionId ?? `draft-${i}`,
        orderIndex: i,
        textMd: o.textMd,
        isCorrect: o.isCorrect,
      })),
    }),
    [question, nextIndex, textMd, timeS, explanationMd, options],
  )

  const issues = validateQuestion(draft, draft.orderIndex + 1)
  const latexErrors = [
    ...findLatexErrors(textMd),
    ...options.flatMap((o) => findLatexErrors(o.textMd)),
    ...findLatexErrors(explanationMd),
  ]

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        textMd: textMd.trim(),
        timeLimitMs: draft.timeLimitMs,
        explanationMd: draft.explanationMd,
        options: options.map((o) => ({ textMd: o.textMd.trim(), isCorrect: o.isCorrect })),
      }
      if (question) {
        await updateQuestion({ questionId: question.questionId, ...payload })
      } else {
        await createQuestion({ versionId, orderIndex: nextIndex, ...payload })
      }
    },
    onSuccess: onSaved,
  })

  /** Exactly one correct option, so choosing one clears the rest (§5.4). */
  function setCorrect(index: number) {
    setOptions((current) => current.map((o, i) => ({ ...o, isCorrect: i === index })))
  }

  return (
    <Card
      title={question ? 'Edit question' : 'New question'}
      className="mt-4"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="grid gap-6 p-5 lg:grid-cols-2">
        {/* ---- editor pane */}
        <div className="space-y-4">
          <Field label="Question" hint="Markdown with **bold**, `code`, and LaTeX in $…$">
            <Textarea
              rows={5}
              value={textMd}
              onChange={(e) => setTextMd(e.target.value)}
              placeholder="Evaluate $\int_0^1 x^2\,dx$"
              autoFocus
              className="font-mono text-sm"
            />
          </Field>

          <div>
            <span className="field-label">Options — exactly one correct</span>
            <ul className="space-y-2">
              {options.map((option, index) => (
                <li key={index} className="flex items-start gap-2">
                  <label className="mt-2 flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="correct-option"
                      checked={option.isCorrect}
                      onChange={() => setCorrect(index)}
                      aria-label={`Option ${OPTION_LETTERS[index]} is correct`}
                    />
                    <span className="w-4 text-xs font-medium text-ink-faint">
                      {OPTION_LETTERS[index]}
                    </span>
                  </label>
                  <Textarea
                    rows={1}
                    value={option.textMd}
                    onChange={(e) =>
                      setOptions((current) =>
                        current.map((o, i) => (i === index ? { ...o, textMd: e.target.value } : o)),
                      )
                    }
                    className="font-mono text-sm"
                  />
                  {options.length > MIN_OPTIONS && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="mt-1"
                      onClick={() =>
                        setOptions((current) => {
                          const next = current.filter((_, i) => i !== index)
                          // Never leave the question with no correct option.
                          if (!next.some((o) => o.isCorrect) && next[0]) next[0].isCorrect = true
                          return next
                        })
                      }
                      aria-label={`Remove option ${OPTION_LETTERS[index]}`}
                    >
                      <Icon name="cross" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {options.length < MAX_OPTIONS && (
              <Button
                size="sm"
                className="mt-2"
                onClick={() => setOptions((c) => [...c, { textMd: '', isCorrect: false }])}
              >
                Add option
              </Button>
            )}
          </div>

          <Field
            label="Time (seconds)"
            hint={`How long this question stays open: ${MIN_TIME_LIMIT_MS / 1000} to ${MAX_TIME_LIMIT_MS / 1000}. Give harder questions longer.`}
          >
            <Input
              type="number"
              inputMode="numeric"
              min={MIN_TIME_LIMIT_MS / 1000}
              max={MAX_TIME_LIMIT_MS / 1000}
              step={1}
              value={timeS}
              onChange={(e) => setTimeS(e.target.value)}
              className="w-32"
            />
          </Field>

          <Field
            label="Explanation (optional)"
            hint="Shown with the answers on the projector and on students' phones, and in their breakdown after results are published. A sentence or two fits the projector; the breakdown always shows all of it."
          >
            <Textarea
              rows={3}
              value={explanationMd}
              onChange={(e) => setExplanationMd(e.target.value)}
              placeholder="Why the answer is right"
              className="font-mono text-sm"
            />
          </Field>


          {issues.length > 0 && (
            <Notice tone="warn" title="Not publishable yet">
              <ul className="mt-1 space-y-0.5">
                {issues.map((issue, i) => (
                  <li key={i}>{issue.detail}</li>
                ))}
              </ul>
            </Notice>
          )}

          {latexErrors.length > 0 && (
            <Notice tone="bad" title="LaTeX will not render">
              <ul className="mt-1 space-y-0.5">
                {latexErrors.map((e, i) => (
                  <li key={i} className="font-mono text-xs">
                    {e}
                  </li>
                ))}
              </ul>
            </Notice>
          )}

          {save.error && <Notice tone="bad">{describeError(save.error)}</Notice>}

          <div className="flex gap-2">
            <Button
              variant="primary"
              busy={save.isPending}
              disabled={issues.length > 0 || latexErrors.length > 0}
              onClick={() => save.mutate()}
            >
              {question ? 'Save question' : 'Add question'}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>

        {/* ---- preview pane, at both widths that matter */}
        <div className="space-y-4">
          <Preview label="Phone" width="max-w-[22rem]">
            <div className="text-base">
              <MarkdownMath source={textMd || 'Question text…'} block />
            </div>
            <ul className="mt-3 space-y-2">
              {options.map((option, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2 border border-line px-3 py-2 text-sm"
                >
                  <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center border border-line text-xs font-medium">
                    {OPTION_LETTERS[i]}
                  </span>
                  <MarkdownMath source={option.textMd || '…'} />
                </li>
              ))}
            </ul>
          </Preview>

          <Preview label="Projector — legible at 15 m" width="w-full">
            {/* Scaled down from 1920×1080; §13 wants the question ≥ 44px and
                options ≥ 32px at full size. */}
            <div className="origin-top-left scale-[0.42]" style={{ width: '238%' }}>
              <div className="text-projector-q font-semibold">
                <MarkdownMath source={textMd || 'Question text…'} block />
              </div>
              <ul className="mt-6 space-y-3">
                {options.map((option, i) => (
                  <li key={i} className="flex items-start gap-4 text-projector-o">
                    <span className="font-semibold text-ink-faint">{OPTION_LETTERS[i]}</span>
                    <MarkdownMath source={option.textMd || '…'} />
                  </li>
                ))}
              </ul>
            </div>
          </Preview>
        </div>
      </div>
    </Card>
  )
}

function Preview({
  label,
  width,
  children,
}: {
  label: string
  width: string
  children: React.ReactNode
}) {
  return (
    <div>
      <p className="mb-1.5 board-label">{label}</p>
      <div className={`overflow-hidden border border-line bg-surface p-4 ${width}`}>
        {children}
      </div>
    </div>
  )
}
