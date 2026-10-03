/**
 * The student's courses: one ruled row per course they are on, the same board
 * the professor's course list is, each opening that course's page (§8.5).
 *
 * Not where a student lands — signing in still opens the join page, because in
 * class the code is the thing they came for. This is where they look back: from
 * the join page, the end of a quiz, or a bookmark.
 */

import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { myEnrolments, type MyEnrolment } from '@data/student.ts'
import { getMyHistory } from '@data/standings.ts'
import { Notice } from '../components/primitives.tsx'
import { Icon, LetterCell } from '../components/board.tsx'
import { StudentShell } from '../components/StudentShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'

export function StudentDashboard() {
  const enrolments = useQuery({ queryKey: ['my-enrolments'], queryFn: myEnrolments })

  return (
    <StudentShell>
      <Link to="/" className="inline-flex items-center gap-1.5 text-[14px] text-ink-muted hover:text-ink">
        <Icon name="arrowLeft" />
        Join a quiz
      </Link>
      <h1 className="display mt-3 text-[52px] lg:text-[96px]">Your courses</h1>
      <p className="mt-3 max-w-prose text-[16px] text-ink-muted lg:text-[18px]">
        Open a course to see every quiz you have sat in it, and your standing once your instructor
        publishes it.
      </p>

      {enrolments.isLoading ? (
        <LoadingScreen />
      ) : enrolments.isError ? (
        <Notice tone="bad" className="mt-8" title="Could not load your courses">
          Check your connection and reload the page.
        </Notice>
      ) : (enrolments.data ?? []).length === 0 ? (
        <Notice tone="neutral" className="mt-8" title="You are not on a course yet">
          Your courses appear here once an instructor adds you to a roster.
        </Notice>
      ) : (
        <div className="mt-10 lg:mt-14">
          <div className="hidden grid-cols-[11rem,1fr,8rem,6rem,9rem] gap-4 pb-2.5 md:grid">
            <span className="board-label">Code</span>
            <span className="board-label">Course</span>
            <span className="board-label text-center">Section</span>
            <span className="board-label text-center">Quizzes</span>
            <span className="board-label text-center">Standing</span>
          </div>
          <ul className="border-b-[3px] border-ink">
            {(enrolments.data ?? []).map((enrolment, i) => (
              <CourseRow key={enrolment.courseId} enrolment={enrolment} marker={'ABC'[i % 3]!} />
            ))}
          </ul>
        </div>
      )}
    </StudentShell>
  )
}

function CourseRow({ enrolment, marker }: { enrolment: MyEnrolment; marker: string }) {
  const history = useQuery({
    queryKey: ['my-history', enrolment.courseId],
    queryFn: () => getMyHistory(enrolment.courseId),
  })
  const data = history.data?.ok ? history.data : null
  const standing = data?.standingsVisible ? (data.standing?.standing ?? null) : null

  return (
    <li className="border-t-[3px] border-ink">
      <Link
        to={`/my/${enrolment.courseId}`}
        className="grid grid-cols-[1fr,auto] items-center gap-x-4 gap-y-1.5 px-1 py-5 transition-colors duration-150 hover:bg-surface-raised md:min-h-[84px] md:grid-cols-[11rem,1fr,8rem,6rem,9rem] md:py-3"
      >
        <span className="flex items-center gap-3">
          <LetterCell letter={marker} state="chosen" size="sm" />
          <span className="whitespace-nowrap text-[17px] font-bold">{enrolment.courseCode}</span>
        </span>
        <span className="col-span-2 min-w-0 text-[22px] font-bold leading-tight md:col-span-1">
          {enrolment.courseName}
        </span>
        <span className="text-[15px] text-ink-muted md:text-center">{enrolment.sectionName}</span>
        <span className="text-right md:text-center">
          <span className="led text-[26px]">{data ? data.quizzes.length : '–'}</span>
          <span className="text-[14px] text-ink-muted md:hidden"> quizzes</span>
        </span>
        <span className="col-span-2 md:col-span-1 md:text-center">
          {standing !== null ? (
            <>
              <span className="text-[14px] text-ink-muted md:hidden">Standing </span>
              <span className="led text-[26px]">{standing}</span>
            </>
          ) : (
            <span className="text-[14px] text-ink-muted">
              {data && !data.standingsVisible ? 'Not published' : '—'}
            </span>
          )}
        </span>
      </Link>
    </li>
  )
}
