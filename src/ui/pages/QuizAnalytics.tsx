/**
 * Quiz analytics — per-section accuracy side by side (PRD §7.3, §9.5).
 *
 * This screen used to be the leak detector. §7.3 accepted that answers travel
 * between rooms and asked for detection instead of prevention, and the detection
 * was this comparison: all sections sat the same questions, so a markedly higher
 * accuracy in a later-delivered section was the signal.
 *
 * That reading is gone. Each section is now dealt its own paper from the pool,
 * avoiding what the other sections were given, so sections usually share no
 * questions at all — there is nothing left to detect a leak WITH, and much less
 * to leak. The trade was deliberate: prevention instead of detection.
 *
 * What the comparison still shows is worth keeping, but it is a different thing:
 * whether the draw dealt one section a harder paper than another. That is the
 * variance we accepted when we chose per-section papers, and this is where it
 * becomes visible.
 */

import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getSectionAnalytics, type SectionAnalytics } from '@data/standings.ts'
import { supabase } from '@data/client.ts'
import { myCapabilities } from '@data/courses.ts'
import { Badge, Card, EmptyState, Notice } from '../components/primitives.tsx'
import { AdminShell, NoCapability } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { Icon } from '../components/board.tsx'

/**
 * Percentage points between sections that is worth a second look.
 *
 * Not a leak signal any more — sections sit different papers, so a gap this wide
 * is most likely the draw handing one section an easier five.
 */
const SPREAD_THRESHOLD = 10

export function QuizAnalytics() {
  const { quizId = '' } = useParams()

  const quiz = useQuery({
    queryKey: ['quiz', quizId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('quizzes')
        .select('id, title, course_id, scheduled_for, counts_toward_standings')
        .eq('id', quizId)
        .single()
      if (error) throw new Error(error.message)
      return data
    },
  })

  // Narrowed into a local first: the query is disabled until it is known, and
  // a non-null assertion on an optional chain is exactly the kind of "it cannot
  // be undefined here" that stops being true after the next edit.
  const capabilityCourseId = quiz.data?.course_id ?? null
  const capabilities = useQuery({
    queryKey: ['capabilities', capabilityCourseId],
    enabled: capabilityCourseId !== null,
    queryFn: () => myCapabilities(capabilityCourseId as string),
  })

  const sections = useQuery({
    queryKey: ['section-analytics', quizId],
    queryFn: () => getSectionAnalytics(quizId),
  })

  if (quiz.isLoading || sections.isLoading || capabilities.isLoading) {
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

  const rows = sections.data ?? []
  const delivered = rows.filter((r) => r.accuracyPct !== null)
  const baseline = delivered[0]?.accuracyPct ?? null
  const suspicious = baseline === null
    ? []
    : delivered.slice(1).filter((r) => (r.accuracyPct ?? 0) - baseline >= SPREAD_THRESHOLD)

  const spanHours = deliverySpanHours(rows)

  return (
    <AdminShell>
      <div className="mb-6">
        <Link
          to={`/admin/courses/${quiz.data!.course_id}/quizzes`}
          className="text-xs text-ink-muted hover:underline"
        >
          <Icon name="arrowLeft" /> Quizzes
        </Link>
        <h1 className="mt-1 font-cond text-[28px] font-semibold leading-tight">{quiz.data!.title}</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Per-section comparison. Each section was dealt its own questions from the pool, so a gap
          here is most likely a difference in how hard those papers were.
        </p>
      </div>

      {suspicious.length > 0 && (
        <Notice tone="warn" title="Sections scored materially differently" className="mb-4">
          <p>
            {suspicious.map((s) => s.sectionName).join(', ')} scored at least {SPREAD_THRESHOLD}{' '}
            percentage points above {delivered[0]!.sectionName}. Since each section sat a different
            draw from the pool, the most likely explanation is that one paper was easier — not that
            a section is stronger, and not that anything leaked.
          </p>
          <p className="mt-1.5">
            Worth checking against past quizzes before drawing a conclusion. §6.5's accuracy-only
            shadow ranking and drop-lowest are what absorb this variance across a semester; one
            quiz's spread is not a reason to act.
          </p>
        </Notice>
      )}

      {spanHours !== null && spanHours > 24 && (
        <Notice tone="warn" title={`Deliveries span ${Math.round(spanHours)} hours`} className="mb-4">
          A longer gap gives a later section more opportunity to hear the questions. Accepted by
          §7.2 as a trade for comparability, and flagged rather than blocked.
        </Notice>
      )}

      {rows.length === 0 ? (
        <Card>
          <EmptyState title="No deliveries yet">
            Open a session for each section to see the comparison.
          </EmptyState>
        </Card>
      ) : (
        <Card title="Sections, in delivery order">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="board-label">
                  <th className="px-5 py-2.5 font-medium">Section</th>
                  <th className="px-5 py-2.5 font-medium">Delivered</th>
                  <th className="px-3 py-2.5 text-right font-medium">Turnout</th>
                  <th className="px-3 py-2.5 text-right font-medium">Questions</th>
                  <th className="px-3 py-2.5 text-right font-medium">Accuracy</th>
                  <th className="px-5 py-2.5 font-medium">vs first</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <SectionRow
                    key={row.sessionId}
                    row={row}
                    baseline={baseline}
                    isFirst={i === 0 && row.accuracyPct !== null}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-5 py-3 text-xs text-ink-faint">
            Accuracy is correct answers over (participants × questions that count), so a section
            where fewer students turned up is still comparable. Voided questions are excluded from
            both sides of that fraction.
          </p>
        </Card>
      )}
    </AdminShell>
  )
}

function SectionRow({
  row,
  baseline,
  isFirst,
}: {
  row: SectionAnalytics
  baseline: number | null
  isFirst: boolean
}) {
  const delta = baseline !== null && row.accuracyPct !== null ? row.accuracyPct - baseline : null
  const turnout =
    row.rosterCount > 0 ? Math.round((row.participants / row.rosterCount) * 100) : null

  return (
    <tr className="data-row">
      <td className="px-5 py-2.5 font-medium">{row.sectionName}</td>
      <td className="px-5 py-2.5 text-ink-muted">
        {row.endedAt ? (
          new Date(row.endedAt).toLocaleString()
        ) : (
          <Badge tone={row.state === 'ENDED' ? 'good' : 'neutral'}>
            {row.state.replace(/_/g, ' ').toLowerCase()}
          </Badge>
        )}
      </td>
      <td className="tabular px-3 py-2.5 text-right">
        {row.participants}/{row.rosterCount}
        {turnout !== null && <span className="ml-1 text-xs text-ink-faint">{turnout}%</span>}
      </td>
      <td className="tabular px-3 py-2.5 text-right text-ink-muted">{row.questionsCounted}</td>
      <td className="tabular px-3 py-2.5 text-right font-medium">
        {row.accuracyPct === null ? '—' : `${row.accuracyPct}%`}
      </td>
      <td className="px-5 py-2.5">
        {isFirst ? (
          <span className="text-xs text-ink-faint">first delivery</span>
        ) : delta === null ? (
          <span className="text-xs text-ink-faint">—</span>
        ) : (
          <Badge tone={delta >= SPREAD_THRESHOLD ? 'warn' : delta <= -SPREAD_THRESHOLD ? 'neutral' : 'neutral'}>
            {delta > 0 ? '+' : ''}
            {delta.toFixed(1)} pts
          </Badge>
        )}
      </td>
    </tr>
  )
}

/** §7.2 — the scheduling window the settings warn about. */
function deliverySpanHours(rows: SectionAnalytics[]): number | null {
  const times = rows
    .map((r) => r.endedAt ?? r.startedAt)
    .filter((t): t is string => t !== null)
    .map((t) => Date.parse(t))
  if (times.length < 2) return null
  return (Math.max(...times) - Math.min(...times)) / 3_600_000
}
