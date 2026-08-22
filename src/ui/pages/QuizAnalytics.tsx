/**
 * Quiz analytics — per-section accuracy side by side (PRD §7.3, §9.5).
 *
 * This screen exists for one reason: all sections take the same bank version at
 * different times, so answers can travel between rooms. §7.3 accepts that risk
 * and asks for detection instead of prevention, and the detection is exactly
 * this comparison — "a markedly higher accuracy in a later-delivered section is
 * the signal".
 *
 * Sections are ordered by delivery time so the comparison reads in the direction
 * a leak would travel. Per-student shuffling does not help here: it defeats "the
 * answer is C" between neighbours, not "the answer to the entropy question is
 * the third one" passed between sections, since they share option text.
 */

import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getSectionAnalytics, type SectionAnalytics } from '@data/standings.ts'
import { supabase } from '@data/client.ts'
import { myCapabilities } from '@data/courses.ts'
import { Badge, Card, EmptyState, Notice } from '../components/primitives.tsx'
import { AdminShell, NoCapability } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'

/** Percentage points above the earliest section that counts as worth a look. */
const LEAK_THRESHOLD = 10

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
    : delivered.slice(1).filter((r) => (r.accuracyPct ?? 0) - baseline >= LEAK_THRESHOLD)

  const spanHours = deliverySpanHours(rows)

  return (
    <AdminShell>
      <div className="mb-6">
        <Link
          to={`/admin/courses/${quiz.data!.course_id}/quizzes`}
          className="text-xs text-ink-muted hover:underline"
        >
          ← Quizzes
        </Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">{quiz.data!.title}</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Per-section comparison. Every section takes the same questions, so this is where a leak
          between rooms would show up.
        </p>
      </div>

      {suspicious.length > 0 && (
        <Notice
          tone="warn"
          title={`A later section scored materially higher`}
          className="mb-4"
        >
          <p>
            {suspicious.map((s) => s.sectionName).join(', ')} scored at least {LEAK_THRESHOLD}{' '}
            percentage points above {delivered[0]!.sectionName}, which was delivered first. That is
            the signal §7.3 describes — it is not proof, and a genuinely stronger section looks the
            same.
          </p>
          <p className="mt-1.5">
            Worth checking against past quizzes before drawing a conclusion. If you do act, voiding
            the affected questions applies to every delivery, which keeps the sections comparable.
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
                <tr className="text-xs uppercase tracking-wide text-ink-faint">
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
          <Badge tone={delta >= LEAK_THRESHOLD ? 'warn' : delta <= -LEAK_THRESHOLD ? 'neutral' : 'neutral'}>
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
