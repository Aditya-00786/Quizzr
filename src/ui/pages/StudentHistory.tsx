/**
 * One course, from the student's side (PRD §8.5): every quiz they have sat in
 * it, their standing, and the top 10 once standings are published.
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

import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getMyHistory, getStandingsBoard, type MyHistory } from '@data/standings.ts'
import { myEnrolments } from '@data/student.ts'
import { Badge, Notice } from '../components/primitives.tsx'
import { Icon, RowMark } from '../components/board.tsx'
import { StudentShell } from '../components/StudentShell.tsx'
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
  // Shared with the course list, so coming from it costs no extra request.
  const enrolments = useQuery({ queryKey: ['my-enrolments'], queryFn: myEnrolments })
  const enrolment = enrolments.data?.find((e) => e.courseId === courseId)

  const data = history.data

  return (
    <StudentShell>
      <Link to="/me" className="inline-flex items-center gap-1.5 text-[14px] text-ink-muted hover:text-ink">
        <Icon name="arrowLeft" />
        Your courses
      </Link>

      {history.isLoading ? (
        <LoadingScreen />
      ) : !data?.ok ? (
        <Notice tone="bad" className="mt-6" title="Not available">
          {data?.error === 'ERR_NOT_ENROLLED'
            ? 'You are not on this course roster.'
            : 'Could not load your results.'}
        </Notice>
      ) : (
        <>
          {enrolment && (
            <p className="mt-4 text-[13px] font-bold uppercase tracking-[0.16em] text-action">
              {enrolment.courseCode} · {enrolment.sectionName}
            </p>
          )}
          <h1 className="display mt-2 text-[44px] lg:text-[72px]">{enrolment?.courseName ?? 'Your results'}</h1>
          <p className="mt-3 max-w-prose text-[16px] text-ink-muted lg:text-[18px]">
            Every number here is computed from your own answers. Nothing is hidden.
          </p>

          <div className="mt-10 lg:grid lg:grid-cols-[minmax(0,1fr),22rem] lg:items-start lg:gap-14">
            <section>
              <h2 className="text-[13px] font-bold uppercase tracking-[0.16em]">Your quizzes</h2>
              <div className="mt-3">
                <QuizList data={data} courseId={courseId} />
              </div>
            </section>

            <div className="mt-10 space-y-8 lg:mt-0">
              <StandingPanel data={data} />
              {board.data?.visible && board.data.top.length > 0 && <TopTen top={board.data.top} />}
            </div>
          </div>

          <p className="mt-12 max-w-prose text-[13px] text-ink-muted">
            If a number here does not look right, show your instructor this page. It is the same
            data they see.
          </p>
        </>
      )}
    </StudentShell>
  )
}

function QuizList({ data, courseId }: { data: MyHistory; courseId: string }) {
  if (data.quizzes.length === 0) {
    return (
      <p className="border-y-[3px] border-ink py-6 text-[16px] text-ink-muted">
        No quizzes yet. Your results appear here after each quiz.
      </p>
    )
  }
  return (
    <ul className="border-b-[3px] border-ink">
      {data.quizzes.map((quiz, i) => (
        <li key={quiz.quiz_id} className={`border-t-[3px] border-ink py-4 ${quiz.dropped ? 'opacity-60' : ''}`}>
          <div className="flex items-center gap-4">
            <RowMark index={i} />
            <div className="min-w-0 flex-1">
              <p className={`text-[17px] font-bold leading-snug lg:text-[19px] ${quiz.dropped ? 'line-through' : ''}`}>
                {quiz.title}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-muted">
                <span>
                  {quiz.scheduled_for ? new Date(quiz.scheduled_for).toLocaleDateString() : 'Date not set'}
                </span>
                {quiz.session_rank !== null && <span>Rank {quiz.session_rank} in your section</span>}
                {data.perQuizMarksEnabled && quiz.session_marks !== null && <span>{quiz.session_marks} marks</span>}
              </p>
              {/* The question-by-question breakdown is released with the
                  standing, for a quiz the student sat — suspended or not. */}
              {(quiz.session_rank !== null || quiz.suspended) &&
                (data.standingsVisible ? (
                  <Link
                    to={`/my/${courseId}/quizzes/${quiz.quiz_id}`}
                    className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-[0.14em] underline decoration-2 underline-offset-4 hover:text-ink-muted"
                  >
                    Question by question
                    <Icon name="arrowRight" />
                  </Link>
                ) : (
                  <p className="mt-1 text-[13px] text-ink-muted">Breakdown after your instructor publishes results.</p>
                ))}
              {(quiz.suspended || quiz.dropped || !quiz.counts_toward_standings || quiz.questions_voided > 0) && (
                <p className="mt-1.5 flex flex-wrap gap-1.5">
                  {quiz.suspended && <Badge tone="bad">suspended</Badge>}
                  {quiz.dropped && <Badge tone="neutral">dropped</Badge>}
                  {!quiz.counts_toward_standings && <Badge tone="warn">not counted</Badge>}
                  {quiz.questions_voided > 0 && <Badge tone="warn">{quiz.questions_voided} voided</Badge>}
                </p>
              )}
            </div>
            {/* Correct out of the questions that count: the number a student can check. */}
            <p className="shrink-0 text-right">
              <span className="led text-[28px] lg:text-[32px]">
                {quiz.suspended ? '—' : `${quiz.correct_count}/${quiz.questions_counted}`}
              </span>
              <span className="block text-[12px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                {quiz.suspended ? 'not counted' : 'correct'}
              </span>
            </p>
          </div>
          {quiz.suspended && (
            <p className="mt-2 pl-[42px] text-[13px] text-ink-muted">
              You were suspended for leaving this quiz, so it does not count for you: it is treated
              as missed. If your instructor reinstates you, it counts, with the answers you gave.
            </p>
          )}
          {quiz.questions_voided > 0 && (
            <p className="mt-2 pl-[42px] text-[13px] text-ink-muted">
              {quiz.questions_voided} question{quiz.questions_voided === 1 ? ' was' : 's were'} voided for
              everyone, so {quiz.questions_voided === 1 ? 'it counts' : 'they count'} for nobody, and{' '}
              {quiz.questions_voided === 1 ? 'is' : 'are'} not in the {quiz.questions_counted} above either.
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}

function StandingPanel({ data }: { data: MyHistory }) {
  const dropped = data.quizzes.filter((q) => q.dropped)
  return (
    <aside className="border-[3px] border-ink p-5 lg:p-6">
      <p className="text-[12px] font-bold uppercase tracking-[0.16em]">Course standing</p>
      {!data.standingsVisible ? (
        <>
          <p className="mt-3 text-[22px] font-black uppercase leading-tight">Not published yet</p>
          <p className="mt-2 text-[15px] text-ink-muted">
            Your instructor publishes standings when they are ready. Your quiz results are already
            final.
          </p>
        </>
      ) : data.standing === null ? (
        <p className="mt-3 text-[15px] text-ink-muted">
          No standing yet. It appears once a quiz has been delivered to every section.
        </p>
      ) : (
        <>
          <p className="led mt-2 text-[72px] leading-none">{data.standing.standing}</p>
          <dl className="mt-4 space-y-1.5 border-t-[3px] border-ink pt-3 text-[15px]">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-muted">Correct this semester</dt>
              <dd className="font-bold tabular-nums">{data.standing.cumCorrect}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-muted">Quizzes counted</dt>
              <dd className="font-bold tabular-nums">
                {data.standing.quizzesAttended}/{data.standing.quizzesEligible}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-[13px] text-ink-muted">
            {data.standingsVisibility === 'live'
              ? 'Provisional: voids and dropped quizzes can still move it. The standing published at the end is the one that counts.'
              : data.publishedAt
                ? `Published ${new Date(data.publishedAt).toLocaleDateString()}. A later change does not alter it until your instructor publishes again.`
                : null}
          </p>
          {/* §8.5 — which quizzes were dropped, and why. The rule is the
              course's; whether it has touched this student yet is theirs, so
              the panel says which, rather than "your lowest is not counted"
              over a standing that counts every quiz. */}
          {data.dropLowestN > 0 && (
            <div className="mt-4 border-t-[3px] border-ink pt-3 text-[14px]">
              <p className="font-bold">
                This course drops your lowest {data.dropLowestN === 1 ? 'quiz' : `${data.dropLowestN} quizzes`}
              </p>
              <p className="mt-1 text-ink-muted">
                {dropped.length > 0
                  ? `Dropped for you: ${dropped.map((q) => q.title).join(', ')}.`
                  : `None dropped yet. It applies once you have more than ${data.dropLowestN === 1 ? 'one quiz' : `${data.dropLowestN} quizzes`} in the course.`}
              </p>
            </div>
          )}
        </>
      )}
    </aside>
  )
}

function TopTen({
  top,
}: {
  top: Array<{ standing: number; displayName: string; cumCorrect: number }>
}) {
  return (
    // §8.4 — the top 10 by name, and nothing else about anyone else.
    <section>
      <h2 className="text-[13px] font-bold uppercase tracking-[0.16em]">Top 10</h2>
      <ol className="mt-3 border-b-2 border-ink">
        {top.map((row, i) => (
          <li
            key={`${row.standing}-${row.displayName}-${i}`}
            className="flex items-center gap-4 border-t-2 border-ink py-2.5 text-[16px]"
          >
            <span className="led w-7 shrink-0 text-right text-[20px]">{row.standing}</span>
            <span className="min-w-0 flex-1 truncate font-medium">{row.displayName}</span>
            <span className="shrink-0 font-black">{row.cumCorrect}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[12px] text-ink-muted">Only the top 10 is shown, by name.</p>
    </section>
  )
}
