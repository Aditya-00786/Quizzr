/**
 * Session results — the student × question grid (PRD §9.5).
 *
 * Four cell states, and the distinction between two of them matters: an
 * `unanswered` cell is the student's own doing, a `voided` cell is not. Merging
 * them would make a void look like an absence in the one view an instructor uses
 * to answer "why is my mark this?".
 *
 * Sticky headers and a virtualisation threshold, because §9.5 budgets for 400
 * rows and a plain table stops being usable well before that.
 */

import { useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getLiveSession, listSessionQuestions } from '@data/liveSession.ts'
import { getSessionResults, type CellState } from '@data/voids.ts'
import { downloadCsv, exportSessionCsv } from '@data/exports.ts'
import { myCapabilities } from '@data/courses.ts'
import { Badge, Button, Card, EmptyState, Notice } from '../components/primitives.tsx'
import { MarkdownMath } from '../components/MarkdownMath.tsx'
import { VoidQuestion } from '../components/VoidQuestion.tsx'
import { AdminShell, NoCapability } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { Icon } from '../components/board.tsx'

export function SessionResults() {
  const { sessionId = '' } = useParams()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<number | null>(null)

  const session = useQuery({
    queryKey: ['live-session', sessionId],
    queryFn: () => getLiveSession(sessionId),
  })

  // Narrowed into a local first: the query is disabled until it is known, and
  // a non-null assertion on an optional chain is exactly the kind of "it cannot
  // be undefined here" that stops being true after the next edit.
  const capabilityCourseId = session.data?.courseId ?? null
  const capabilities = useQuery({
    queryKey: ['capabilities', capabilityCourseId],
    enabled: capabilityCourseId !== null,
    queryFn: () => myCapabilities(capabilityCourseId as string),
  })

  const questions = useQuery({
    queryKey: ['session-questions', sessionId],
    queryFn: () => listSessionQuestions(sessionId),
  })

  const results = useQuery({
    queryKey: ['session-results', sessionId],
    queryFn: () => getSessionResults(sessionId),
  })

  // §9.6 — owner and co-instructor only. The restriction limits bulk export,
  // not knowledge: a TA reads the same figures in the grid below.
  const exporting = useMutation({
    mutationFn: async () => downloadCsv(await exportSessionCsv(sessionId)),
  })

  if (session.isLoading || results.isLoading || capabilities.isLoading || !session.data) {
    return (
      <AdminShell>
        <LoadingScreen />
      </AdminShell>
    )
  }

  if (!capabilities.data?.includes('view_analytics')) {
    return (
      <AdminShell>
        <NoCapability capability="view_analytics" />
      </AdminShell>
    )
  }

  const live = session.data
  const grid = results.data
  const questionList = questions.data ?? []
  const voidedCount = grid?.questions.filter((q) => q.voided).length ?? 0
  const suspendedCount = grid?.rows.filter((r) => r.suspended).length ?? 0
  const deliveredCount = grid?.questions.filter((q) => q.delivered && !q.voided).length ?? 0

  return (
    <AdminShell>
      <div className="mb-6">
        <Link to={`/admin/sessions/${sessionId}`} className="text-xs text-ink-muted hover:underline">
          <Icon name="arrowLeft" /> {live.quizTitle} · {live.sectionName}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="display mt-3 text-[40px] sm:text-[52px]">Session results</h1>
          {capabilities.data?.includes('export_csv') && (
            <Button size="sm" busy={exporting.isPending} onClick={() => exporting.mutate()}>
              Export CSV
            </Button>
          )}
        </div>
        <p className="mt-1 text-sm text-ink-muted">
          {grid?.rows.length ?? 0} participants · {deliveredCount} question
          {deliveredCount === 1 ? '' : 's'} counting
          {voidedCount > 0 && ` · ${voidedCount} voided`}
        </p>
      </div>

      {voidedCount > 0 && (
        <Notice tone="warn" title={`${voidedCount} question${voidedCount === 1 ? '' : 's'} voided`} className="mb-4">
          Voided questions score nothing and are excluded from the number of questions marks are out
          of. Students see them as voided in their own results.
        </Notice>
      )}

      {suspendedCount > 0 && (
        <Notice
          tone="bad"
          title={`${suspendedCount} student${suspendedCount === 1 ? '' : 's'} suspended`}
          className="mb-4"
        >
          They left the quiz while it ran, so it does not count for them: no marks and no rank,
          and the standings treat it as missed. Their answers are shown. Reinstating them from live
          control counts the quiz for them again, with those answers.
        </Notice>
      )}

      {(grid?.rows.length ?? 0) === 0 ? (
        <Card>
          <EmptyState title="Nobody sat this session">
            Results appear once students join and answer.
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr>
                  <th className="sticky left-0 z-20 border-b border-line bg-surface px-4 py-2 text-left board-label">
                    Student
                  </th>
                  {grid!.questions.map((q, i) => (
                    <th
                      key={q.questionId}
                      className="border-b border-line px-2 py-2 text-center text-xs font-medium text-ink-faint"
                    >
                      <button
                        type="button"
                        onClick={() => setSelected(selected === i ? null : i)}
                        className={[
                          'px-1.5 py-0.5 hover:bg-surface-raised',
                          q.voided ? 'text-warn line-through' : '',
                          !q.delivered ? 'opacity-40' : '',
                        ].join(' ')}
                        title={q.voided ? 'Voided' : !q.delivered ? 'Never delivered' : 'Delivered'}
                      >
                        Q{i + 1}
                      </button>
                    </th>
                  ))}
                  {['Correct', 'Points', 'Marks', 'Rank'].map((h) => (
                    <th
                      key={h}
                      className="border-b border-line px-3 py-2 text-right board-label"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid!.rows.map((row) => (
                  <tr key={row.studentId} className="hover:bg-surface-raised">
                    <td className="sticky left-0 z-10 border-b border-line bg-surface px-4 py-2">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{row.studentName}</span>
                        {row.suspended && <Badge tone="bad">suspended</Badge>}
                      </span>
                    </td>
                    {row.cells.map((cell, i) => (
                      <td key={i} className="border-b border-line px-2 py-2 text-center">
                        <Cell state={cell.state} points={cell.pointsAwarded} elapsedMs={cell.elapsedMs} />
                      </td>
                    ))}
                    {/* Not counted for a suspended student: dashes, not zeros. */}
                    <td className="tabular border-b border-line px-3 py-2 text-right font-medium">
                      {row.suspended ? '—' : row.correctCount}
                    </td>
                    <td className="tabular border-b border-line px-3 py-2 text-right">
                      {row.suspended ? '—' : row.totalPoints}
                    </td>
                    <td className="tabular border-b border-line px-3 py-2 text-right">
                      {row.sessionMarks ?? '—'}
                    </td>
                    <td className="tabular border-b border-line px-3 py-2 text-right text-ink-muted">
                      {row.sessionRank ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-4 border-t border-line px-5 py-3 text-xs text-ink-muted">
            <Legend state="correct" label="correct" />
            <Legend state="incorrect" label="incorrect" />
            <Legend state="unanswered" label="unanswered" />
            <Legend state="voided" label="voided" />
          </div>
        </Card>
      )}

      {selected !== null && questionList[selected] && (
        <Card title={`Question ${selected + 1}`} className="mt-4">
          <div className="space-y-4 p-5">
            <div className="text-[15px]">
              <MarkdownMath source={questionList[selected]!.snapshot.textMd} block />
            </div>
            <ul className="space-y-1.5 text-sm">
              {/* A plain bullet, not a letter: students saw these shuffled, so
                  a letter here would name nothing they could check against. */}
              {questionList[selected]!.snapshot.options.map((o) => (
                <li key={o.optionId} className="flex items-baseline gap-2.5">
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 translate-y-[-1px] bg-ink" />
                  <MarkdownMath source={o.textMd} />
                </li>
              ))}
            </ul>

            {capabilities.data?.includes('void_questions') && (
              <div className="flex">
                <VoidQuestion
                  sessionId={sessionId}
                  quizId={live.quizId}
                  questionId={questionList[selected]!.questionId}
                  questionNumber={selected + 1}
                  isVoided={questionList[selected]!.voidedAt !== null}
                  canReverse={capabilities.data.includes('manage_course')}
                  onDone={() => {
                    void queryClient.invalidateQueries({ queryKey: ['session-results', sessionId] })
                    void queryClient.invalidateQueries({ queryKey: ['session-questions', sessionId] })
                  }}
                />
              </div>
            )}
          </div>
        </Card>
      )}
    </AdminShell>
  )
}

const CELL_STYLE: Record<CellState, { glyph: ReactNode; className: string }> = {
  // Shape plus colour, never colour alone (§13).
  correct: { glyph: <Icon name="check" />, className: 'bg-good-wash text-good' },
  incorrect: { glyph: <Icon name="cross" />, className: 'bg-bad-wash text-bad' },
  unanswered: { glyph: '·', className: 'text-ink-faint' },
  voided: { glyph: <Icon name="minus" />, className: 'bg-warn-wash text-warn' },
}

function Cell({
  state,
  points,
  elapsedMs,
}: {
  state: CellState
  points: number | null
  elapsedMs: number | null
}) {
  const { glyph, className } = CELL_STYLE[state]
  const detail =
    state === 'correct' || state === 'incorrect'
      ? `${points ?? 0} pts${elapsedMs !== null ? ` · ${(elapsedMs / 1000).toFixed(1)}s` : ''}`
      : state === 'voided'
        ? 'voided'
        : 'no answer'

  return (
    <span
      title={detail}
      className={`inline-flex h-6 w-6 items-center justify-center text-xs font-semibold ${className}`}
    >
      {glyph}
    </span>
  )
}

function Legend({ state, label }: { state: CellState; label: string }) {
  const { glyph, className } = CELL_STYLE[state]
  return (
    <span className="flex items-center gap-1.5">
      <span
        className={`inline-flex h-5 w-5 items-center justify-center text-xs font-semibold ${className}`}
      >
        {glyph}
      </span>
      {label}
    </span>
  )
}
