/**
 * A student's own results and standing (PRD §8.5).
 *
 * "A student sees their own per-quiz results and standing, INCLUDING WHICH
 * QUIZZES WERE DROPPED AND WHY. If drop-lowest is applied silently, students
 * cannot check their own standing, and unexplained numbers are what generate
 * appeals."
 *
 * So the dropped quizzes are shown, struck through, with the reason stated —
 * and the arithmetic is laid out so a student can add it up themselves. That is
 * the entire purpose of the page: a number a student can check is a number they
 * do not need to argue about.
 */

import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getMyHistory, getStandingsBoard } from '@data/standings.ts'
import { Badge, Card, EmptyState, Notice } from '../components/primitives.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'

export function StudentHistory() {
  const { courseId = '' } = useParams()

  const history = useQuery({
    queryKey: ['my-history', courseId],
    queryFn: () => getMyHistory(courseId),
  })

  const board = useQuery({
    queryKey: ['standings-board', courseId],
    queryFn: () => getStandingsBoard(courseId),
  })

  if (history.isLoading) return <LoadingScreen />

  const data = history.data
  if (!data?.ok) {
    return (
      <div className="mx-auto max-w-md px-5 py-16">
        <Notice tone="bad" title="Not available">
          {data?.error === 'ERR_NOT_ENROLLED'
            ? 'You are not on this course roster.'
            : 'Could not load your results.'}
        </Notice>
      </div>
    )
  }

  const counted = data.quizzes.filter((q) => q.counts_toward_standings && !q.dropped)
  const dropped = data.quizzes.filter((q) => q.dropped)

  return (
    <div className="mx-auto max-w-2xl px-5 py-8">
      <h1 className="font-cond text-[28px] font-semibold leading-tight">Your results</h1>
      <p className="mt-1 text-sm text-ink-muted">
        Every number here is computed from your own answers. Nothing is hidden.
      </p>

      {/* The standing, or an honest statement of why there isn't one yet. */}
      <Card className="mt-6" title="Standing">
        {!data.standingsVisible ? (
          <div className="px-5 py-5">
            <Notice tone="neutral" title="Not published yet">
              Your instructor publishes standings when they are ready. Your per-quiz results below
              are already final.
            </Notice>
          </div>
        ) : data.standing === null ? (
          <div className="px-5 py-5">
            <p className="text-sm text-ink-muted">
              No standing yet — it appears once a quiz has been delivered by every section.
            </p>
          </div>
        ) : (
          <div className="space-y-4 px-5 py-5">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <p className="flex items-baseline gap-3">
                <span className="board-label">Standing</span>
                <span className="led text-[56px] text-accent">{data.standing.standing}</span>
              </p>
              <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div>
                  <dt className="text-xs text-ink-faint">Correct this semester</dt>
                  <dd className="tabular font-medium">{data.standing.cumCorrect}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-faint">Points</dt>
                  <dd className="tabular font-medium">{data.standing.cumPoints}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-faint">Quizzes counted</dt>
                  <dd className="tabular font-medium">
                    {data.standing.quizzesAttended}/{data.standing.quizzesEligible}
                  </dd>
                </div>
              </dl>
            </div>

            {data.standingsVisibility === 'live' && (
              <Notice tone="warn" title="Provisional until the end of the semester">
                Voided questions and the dropped-quiz setting can move this. The published standing
                at the end is the authoritative one.
              </Notice>
            )}
            {data.publishedAt && data.standingsVisibility === 'on_publish' && (
              <p className="text-xs text-ink-faint">
                Published {new Date(data.publishedAt).toLocaleString()}. A later change does not
                alter this until your instructor publishes again.
              </p>
            )}

            {/* §8.5 — which quizzes were dropped, and why. */}
            {data.dropLowestN > 0 && (
              <Notice tone="neutral" title={`Your lowest ${data.dropLowestN} quiz${data.dropLowestN === 1 ? '' : 'zes'} ${data.dropLowestN === 1 ? 'is' : 'are'} not counted`}>
                <p>
                  Because missed quizzes score zero, they are dropped first. That is the point of the
                  allowance — it absorbs an absence before it costs you.
                </p>
                {dropped.length > 0 && (
                  <p className="mt-1.5">
                    Dropped for you: {dropped.map((q) => q.title).join(', ')}.
                  </p>
                )}
              </Notice>
            )}
          </div>
        )}
      </Card>

      <Card className="mt-4" title="Per quiz">
        {data.quizzes.length === 0 ? (
          <EmptyState title="No quizzes yet">
            Your results appear here after each quiz.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {data.quizzes.map((quiz) => (
              <li
                key={quiz.quiz_id}
                className={`px-5 py-4 ${quiz.dropped ? 'bg-surface-sunken' : ''}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`font-medium ${quiz.dropped ? 'text-ink-muted line-through' : ''}`}>
                      {quiz.title}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-faint">
                      {quiz.scheduled_for
                        ? new Date(quiz.scheduled_for).toLocaleDateString()
                        : 'Date not set'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {quiz.dropped && <Badge tone="neutral">dropped</Badge>}
                    {!quiz.counts_toward_standings && <Badge tone="warn">not counted</Badge>}
                    {quiz.questions_voided > 0 && (
                      <Badge tone="warn">
                        {quiz.questions_voided} voided
                      </Badge>
                    )}
                  </div>
                </div>

                <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                  <div>
                    <dt className="text-xs text-ink-faint">Correct</dt>
                    <dd className="tabular font-medium">
                      {quiz.correct_count} of {quiz.questions_counted}
                    </dd>
                  </div>
                  {data.perQuizMarksEnabled && (
                    <div>
                      <dt className="text-xs text-ink-faint">Marks</dt>
                      <dd className="tabular font-medium">{quiz.session_marks ?? '—'}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs text-ink-faint">Points</dt>
                    <dd className="tabular text-ink-muted">{quiz.total_points}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-faint">Rank in your section</dt>
                    <dd className="tabular text-ink-muted">{quiz.session_rank ?? '—'}</dd>
                  </div>
                </dl>

                {quiz.questions_voided > 0 && (
                  <p className="mt-2 text-xs text-ink-muted">
                    {quiz.questions_voided} question{quiz.questions_voided === 1 ? ' was' : 's were'}{' '}
                    voided for everyone, so {quiz.questions_voided === 1 ? 'it' : 'they'} count for
                    nobody — and {quiz.questions_voided === 1 ? 'it is' : 'they are'} not in the{' '}
                    {quiz.questions_counted} above either.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* §8.4 — the top 10 by name, and nothing else about anyone else. */}
      {board.data?.visible && board.data.top.length > 0 && (
        <Card className="mt-4" title="Top 10">
          <ol className="divide-y divide-line">
            {board.data.top.map((row, i) => (
              <li
                key={`${row.standing}-${row.displayName}-${i}`}
                className="flex items-center gap-3 px-5 py-2 text-sm"
              >
                <span className="tabular w-6 shrink-0 text-ink-faint">{row.standing}</span>
                <span className="min-w-0 flex-1 truncate">{row.displayName}</span>
                <span className="tabular shrink-0 font-medium">{row.cumCorrect}</span>
              </li>
            ))}
          </ol>
          <p className="border-t border-line px-5 py-2.5 text-xs text-ink-faint">
            Only the top 10 is shown, by name.
          </p>
        </Card>
      )}

      <p className="mt-6 text-xs text-ink-faint">
        Counted quizzes: {counted.length}. If a number here does not look right, show your
        instructor this page — it is the same data they see.
      </p>
    </div>
  )
}
