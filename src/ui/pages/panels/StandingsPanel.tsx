/**
 * Course standings (PRD §6.4, §6.5, §7.4, §9.5).
 *
 * §6.5 exists because bonus marks hang on a boundary, and this screen is the
 * defence of that boundary. Four things it must show, all of them here:
 *
 *   the cutoff, drawn as a line in the table
 *   near-boundary students, flagged, so an effectively-tied pair is not invisible
 *   the accuracy-only shadow rank alongside — if the cutoff is identical under
 *     both, award with confidence; if it differs, you see exactly who is affected
 *   every student tied at the cutoff, even if the list runs past N, because
 *     breaking such a tie arbitrarily is what looks unfair when marks attach
 *
 * The PRD also asks for two facts to be stated plainly in the UI, because both
 * generate questions otherwise: that cum_correct ties are frequent so points
 * usually decide the boundary, and that longer quizzes contribute more.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  publishStandings,
  readStandings,
  recomputeStandings,
  type StandingsRow,
} from '@data/standings.ts'
import { downloadCsv, exportCourseCsv } from '@data/exports.ts'
import { Badge, Button, Card, EmptyState, Notice } from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { Icon } from '../../components/board.tsx'
import { describeError, describeFailure } from '../../errors.ts'

export function StandingsPanel({
  courseId,
  canPublish,
  canExport,
}: {
  courseId: string
  canPublish: boolean
  canExport: boolean
}) {
  const queryClient = useQueryClient()
  const [expanded, setExpanded] = useState<string | null>(null)

  const view = useQuery({
    queryKey: ['standings', courseId],
    queryFn: () => readStandings(courseId, 'staff'),
  })

  const recompute = useMutation({
    mutationFn: () => recomputeStandings(courseId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['standings', courseId] }),
  })

  const publish = useMutation({
    mutationFn: () => publishStandings(courseId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['standings', courseId] }),
  })

  const exporting = useMutation({
    mutationFn: async () => downloadCsv(await exportCourseCsv(courseId)),
  })

  if (view.isLoading) return <LoadingScreen />
  if (view.error) {
    return (
      <Notice tone="bad" title="Could not load standings">
        {describeError(view.error)}
      </Notice>
    )
  }

  const data = view.data!
  if (!data.ok) {
    return (
      <Notice tone="bad" title="Standings unavailable">
        {data.error ?? 'Unknown error'}
      </Notice>
    )
  }

  const rows = data.rows
  const cutoff = data.cutoffTopN
  const excluded = data.eligibility.filter((e) => !e.eligible)
  const disagreements = rows.filter(
    (r) => cutoff !== null && (r.standing <= cutoff) !== (r.accuracyOnlyRank <= cutoff),
  )

  // Everyone tied at the cutoff is shown, even past N (§6.5).
  const cutoffBoundaryRank =
    cutoff === null ? null : Math.max(...rows.filter((r) => r.standing <= cutoff).map((r) => r.standing), 0)

  return (
    <div className="space-y-4">
      <Card
        title="Course standings"
        description="Ranked by total correct answers, then points, then mean rank — all over retained quizzes only."
        actions={
          <>
            <Button size="sm" busy={recompute.isPending} onClick={() => recompute.mutate()}>
              Recompute
            </Button>
            {canExport && (
              <Button size="sm" busy={exporting.isPending} onClick={() => exporting.mutate()}>
                Export CSV
              </Button>
            )}
            {canPublish && (
              <Button
                size="sm"
                variant="primary"
                busy={publish.isPending}
                onClick={() => publish.mutate()}
              >
                Publish
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3 px-5 py-4">
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge>{rows.length} students</Badge>
            <Badge>
              drop lowest {data.dropLowestN}
            </Badge>
            {cutoff !== null && <Badge tone="accent">cutoff top {cutoff}</Badge>}
            <Badge tone={data.standingsVisibility === 'live' ? 'warn' : 'neutral'}>
              {data.standingsVisibility === 'live' ? 'live to students' : 'on publish'}
            </Badge>
            {data.lastPublished && (
              <Badge tone="good">
                published {new Date(data.lastPublished.publishedAt).toLocaleDateString()}
              </Badge>
            )}
          </div>

          {data.dropWarning && <Notice tone="warn">{data.dropWarning}</Notice>}

          {recompute.data?.ok && (
            <Notice tone="good">
              Recomputed {recompute.data.students} students over{' '}
              {recompute.data.eligibleQuizzes} quizzes.
            </Notice>
          )}

          {publish.data?.ok && (
            <Notice tone="good" title="Published an immutable snapshot">
              {publish.data.students} students. A later void will not change what students already
              saw — re-publishing creates a new snapshot.
              {(publish.data.heldBackQuizzes ?? 0) > 0 &&
                ` ${publish.data.heldBackQuizzes} quiz(zes) held back because a section has not delivered them yet.`}
            </Notice>
          )}
          {publish.data && !publish.data.ok && (
            <Notice tone="bad">{describeFailure(publish.data)}</Notice>
          )}
          {exporting.error && <Notice tone="bad">{describeError(exporting.error)}</Notice>}

          {/* Both facts §6.4 asks to be stated plainly, because both generate
              questions otherwise. */}
          <Notice tone="neutral" title="How to read this">
            <p>
              Total correct is a coarse integer, so ties near the top are frequent — in practice the{' '}
              <strong>points tiebreak decides the boundary most of the time</strong>. That is
              defensible because the explanation is clean: "you both got the same number right, she
              was faster."
            </p>
            <p className="mt-1.5">
              Longer quizzes contribute more to the total. Under sum-of-correct that is intended: the
              metric is literally how many questions you got right this semester.
            </p>
            <p className="mt-1.5">
              The platform does not compute bonus marks. It publishes the ranking and marks the
              cutoff — you award.
            </p>
          </Notice>

          {cutoff !== null && disagreements.length > 0 && (
            <Notice
              tone="warn"
              title={`${disagreements.length} student${disagreements.length === 1 ? '' : 's'} land differently under accuracy-only ranking`}
            >
              The cutoff is not identical under both rankings. These are exactly the students a
              contested boundary would be about — they are marked with a warning below.
            </Notice>
          )}
          {cutoff !== null && disagreements.length === 0 && rows.length > 0 && (
            <Notice tone="good" title="Both rankings agree at the cutoff">
              The same students are above the line whether or not speed counts, so the boundary can
              be awarded with confidence.
            </Notice>
          )}
        </div>
      </Card>

      {excluded.length > 0 && (
        <Card title="Quizzes not counted">
          <ul className="divide-y divide-line text-sm">
            {excluded.map((e) => (
              <li key={e.quizId} className="flex items-center justify-between gap-3 px-5 py-2.5">
                <span>{e.title ?? e.quizId}</span>
                <Badge tone={e.reason === 'incomplete' ? 'warn' : 'neutral'}>
                  {explainExclusion(e.reason)}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {rows.length === 0 ? (
        <Card>
          <EmptyState title="No standings yet">
            Standings appear once a quiz has been delivered by every section.
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="board-label">
                  <th className="px-5 py-2.5 font-medium">#</th>
                  <th className="px-5 py-2.5 font-medium">Student</th>
                  <th className="px-3 py-2.5 text-right font-medium">Correct</th>
                  <th className="px-3 py-2.5 text-right font-medium">Points</th>
                  <th className="px-3 py-2.5 text-right font-medium">Mean rank</th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Ranked on correct answers alone, ignoring speed">
                    Accuracy rank
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">Quizzes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  const previous = rows[i - 1]
                  // The cutoff line is drawn after the last student inside it,
                  // including anyone tied with them.
                  const drawLine =
                    cutoffBoundaryRank !== null &&
                    previous !== undefined &&
                    previous.standing <= cutoffBoundaryRank &&
                    row.standing > cutoffBoundaryRank

                  return (
                    <>
                      {drawLine && (
                        <tr key={`cutoff-${row.studentId}`}>
                          <td colSpan={7} className="px-5 py-1">
                            <div className="flex items-center gap-3">
                              <span className="h-[3px] flex-1 bg-shape-red" />
                              <span className="text-xs font-bold uppercase tracking-[0.16em] text-accent">
                                cutoff — top {cutoff}
                              </span>
                              <span className="h-[3px] flex-1 bg-shape-red" />
                            </div>
                          </td>
                        </tr>
                      )}
                      <StandingRowView
                        key={row.studentId}
                        row={row}
                        cutoff={cutoff}
                        expanded={expanded === row.studentId}
                        onToggle={() =>
                          setExpanded(expanded === row.studentId ? null : row.studentId)
                        }
                      />
                    </>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}

function StandingRowView({
  row,
  cutoff,
  expanded,
  onToggle,
}: {
  row: StandingsRow
  cutoff: number | null
  expanded: boolean
  onToggle: () => void
}) {
  const disagrees =
    cutoff !== null && (row.standing <= cutoff) !== (row.accuracyOnlyRank <= cutoff)

  return (
    <>
      <tr
        className={[
          'data-row cursor-pointer',
          row.cutoffFlag === 'near_above' || row.cutoffFlag === 'near_below'
            ? 'bg-warn-wash/40'
            : '',
        ].join(' ')}
        onClick={onToggle}
      >
        <td className="tabular px-5 py-2.5 font-medium">{row.standing}</td>
        <td className="px-5 py-2.5">
          <span className="font-medium">{row.displayName}</span>
          {/* Near-boundary flagging (§6.5): an effectively-tied pair either side
              of the line must not be invisible. */}
          {row.cutoffFlag === 'near_above' && (
            <Badge tone="warn" className="ml-2">
              just above
            </Badge>
          )}
          {row.cutoffFlag === 'near_below' && (
            <Badge tone="warn" className="ml-2">
              just below
            </Badge>
          )}
          {disagrees && (
            <Badge tone="bad" className="ml-2" >
              <Icon name="alert" /> shadow differs
            </Badge>
          )}
        </td>
        <td className="tabular px-3 py-2.5 text-right font-medium">{row.cumCorrect}</td>
        <td className="tabular px-3 py-2.5 text-right">{row.cumPoints}</td>
        <td className="tabular px-3 py-2.5 text-right text-ink-muted">
          {row.meanRank === null ? '—' : row.meanRank.toFixed(2)}
        </td>
        <td className="tabular px-3 py-2.5 text-right text-ink-muted">{row.accuracyOnlyRank}</td>
        <td className="tabular px-3 py-2.5 text-right text-ink-muted">
          {row.quizzesAttended}/{row.quizzesEligible}
          {row.quizzesDropped > 0 && (
            <span className="ml-1 text-warn" title={`${row.quizzesDropped} dropped`}>
              −{row.quizzesDropped}
            </span>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-line bg-surface-sunken">
          <td colSpan={7} className="px-5 py-3 text-sm">
            <p className="board-label">
              Dropped quizzes
            </p>
            {row.droppedQuizzes.length === 0 ? (
              <p className="mt-1 text-ink-muted">None dropped.</p>
            ) : (
              <ul className="mt-1 space-y-0.5 text-ink-muted">
                {row.droppedQuizzes.map((q) => (
                  <li key={q.quizId}>
                    {q.title} — lowest scoring, dropped under drop-lowest
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-ink-faint">
              Every level of the ranking — correct total, points and mean rank — is computed over the
              retained quizzes only.
            </p>
          </td>
        </tr>
      )}
    </>
  )
}

function explainExclusion(reason?: string): string {
  switch (reason) {
    case 'excluded_by_instructor':
      return 'excluded'
    case 'deleted':
      return 'deleted'
    case 'abandoned':
      return 'abandoned — costs nobody a drop'
    case 'fully_voided':
      return 'fully voided'
    case 'incomplete':
      return 'a section has not delivered it'
    default:
      return reason ?? 'not counted'
  }
}
