/**
 * A student's breakdown of one quiz they sat (§8.5): every question their
 * section was asked, the right answer, the answer they gave, and where that
 * left them in the section.
 *
 * Released with the standing — once the instructor publishes, or always under
 * live standings — and only for an ended session the student took part in; the
 * server decides both (my_quiz_review), so this page only explains a refusal.
 *
 * Options are lettered in the order this student saw them on their phone, so
 * "I picked B" means the same B here as it did in the room.
 */

import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { shuffleOptionsForStudent } from '@core/shuffle.ts'
import { getQuizReview, type QuizReview as Review } from '@data/standings.ts'
import { myEnrolments } from '@data/student.ts'
import { Badge, Notice } from '../components/primitives.tsx'
import { Icon, LetterCell, type CellState } from '../components/board.tsx'
import { MarkdownMath } from '../components/MarkdownMath.tsx'
import { StudentShell } from '../components/StudentShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export function QuizReview() {
  const { courseId = '', quizId = '' } = useParams()
  const review = useQuery({ queryKey: ['quiz-review', quizId], queryFn: () => getQuizReview(quizId) })
  const enrolments = useQuery({ queryKey: ['my-enrolments'], queryFn: myEnrolments })
  const enrolment = enrolments.data?.find((e) => e.courseId === courseId)
  const data = review.data

  return (
    <StudentShell>
      <Link
        to={`/my/${courseId}`}
        className="inline-flex items-center gap-1.5 text-[14px] text-ink-muted hover:text-ink"
      >
        <Icon name="arrowLeft" />
        {enrolment?.courseName ?? 'Your course'}
      </Link>

      {review.isLoading ? (
        <LoadingScreen />
      ) : !data?.ok ? (
        <Notice tone="neutral" className="mt-6" title="No breakdown for this quiz">
          {data?.error === 'ERR_NOT_PUBLISHED'
            ? 'Your instructor has not published results yet. The breakdown appears here when they do.'
            : data?.error === 'ERR_NOT_SAT'
              ? 'You did not sit this quiz, so there is nothing to break down.'
              : 'This quiz is not available to you.'}
        </Notice>
      ) : (
        <>
          <p className="mt-4 text-[13px] font-bold uppercase tracking-[0.16em] text-action">
            {enrolment ? `${enrolment.courseCode} · ` : ''}
            {data.sectionName}
          </p>
          <h1 className="display mt-2 text-[40px] lg:text-[64px]">{data.quizTitle}</h1>
          {data.endedAt && (
            <p className="mt-2 text-[15px] text-ink-muted">
              Sat {new Date(data.endedAt).toLocaleDateString()}
            </p>
          )}

          <Summary data={data} />

          <h2 className="mt-12 text-[13px] font-bold uppercase tracking-[0.16em]">Question by question</h2>
          {/* Each question is its own framed card, so where one ends is never in
              doubt; inside it only hairlines, and the two options that matter
              are told apart by a tint and a label, not by another heavy rule. */}
          <ol className="mt-4 max-w-4xl space-y-6">
            {data.questions.map((q, i) => (
              <QuestionBreakdown key={q.questionId} number={i + 1} question={q} studentId={data.studentId} />
            ))}
          </ol>
        </>
      )}
    </StudentShell>
  )
}

function Summary({ data }: { data: Review }) {
  const voided = data.questions.filter((q) => q.voided).length
  return (
    <dl className="mt-8 grid grid-cols-2 border-y-[3px] border-ink sm:grid-cols-3">
      <div className="border-r-[3px] border-ink py-4 pr-4">
        <dt className="text-[12px] font-bold uppercase tracking-[0.16em]">Correct</dt>
        <dd className="led mt-1 text-[44px] leading-none lg:text-[64px]">
          {data.correct}/{data.delivered}
        </dd>
      </div>
      <div className="py-4 pl-4 sm:border-r-[3px] sm:border-ink sm:pr-4">
        <dt className="text-[12px] font-bold uppercase tracking-[0.16em]">Rank in section</dt>
        <dd className="mt-1 flex items-baseline gap-2">
          <span className="led text-[44px] leading-none lg:text-[64px]">{data.rank ?? '—'}</span>
          <span className="text-[15px] text-ink-muted">of {data.sectionSize}</span>
        </dd>
      </div>
      <div className="col-span-2 border-t-[3px] border-ink py-4 sm:col-span-1 sm:border-t-0 sm:pl-4">
        <dt className="text-[12px] font-bold uppercase tracking-[0.16em]">Voided</dt>
        <dd className="mt-1 text-[15px] text-ink-muted">
          {voided === 0
            ? 'None. Every question counts.'
            : `${voided} question${voided === 1 ? '' : 's'}, removed for everyone and not in the ${data.delivered} above.`}
        </dd>
      </div>
    </dl>
  )
}

function QuestionBreakdown({
  number,
  question,
  studentId,
}: {
  number: number
  question: Review['questions'][number]
  studentId: string
}) {
  const options = useMemo(
    () => shuffleOptionsForStudent(question.options, studentId, question.questionId),
    [question.options, question.questionId, studentId],
  )
  const answered = question.myOptionId !== null

  return (
    <li className="border-[3px] border-ink bg-surface-field px-5 py-5 lg:px-7 lg:py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="display text-[28px] lg:text-[36px]">Q{number}</p>
        {question.voided ? (
          <Badge tone="warn">Voided</Badge>
        ) : !answered ? (
          <Badge tone="neutral">Not answered</Badge>
        ) : question.myCorrect ? (
          <Badge tone="good">Correct</Badge>
        ) : (
          <Badge tone="bad">Incorrect</Badge>
        )}
      </div>

      <div className="mt-3 text-[18px] font-medium leading-snug lg:text-[20px]">
        <MarkdownMath source={question.textMd} block />
      </div>

      {question.voided && (
        <p className="mt-2 text-[14px] text-ink-muted">
          Voided for everyone: it counts for nobody, whatever was answered.
        </p>
      )}

      <ul className="mt-4 divide-y divide-line border-y border-line">
        {options.map((option, i) => {
          const mine = option.optionId === question.myOptionId
          const cell: CellState = option.isCorrect ? 'correct' : mine ? 'wrong' : 'muted'
          return (
            <li
              key={option.optionId}
              className={`flex items-center gap-4 px-3 py-2.5 ${option.isCorrect ? 'bg-good-wash' : mine ? 'bg-bad-wash' : ''}`}
            >
              <LetterCell letter={OPTION_LETTERS[i] ?? '?'} state={cell} size="sm" />
              {/* On a phone the label sits under the option, so it never
                  squeezes the text; from sm up it stands at the right. */}
              <div className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-4">
                <span
                  className={`block min-w-0 text-[16px] leading-snug lg:text-[18px] ${option.isCorrect || mine ? 'font-bold' : 'text-ink-muted'}`}
                >
                  <MarkdownMath source={option.textMd} />
                </span>
                {/* Words as well as colour: the label says which row is which. */}
                {(option.isCorrect || mine) && (
                  // Ink text on both tints (red text on the red tint falls short
                  // of AA at this size); the cross carries the red.
                  <span className="mt-1 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-ink sm:mt-0 sm:shrink-0">
                    <Icon name={option.isCorrect ? 'check' : 'cross'} className={option.isCorrect ? '' : 'text-bad'} />
                    {option.isCorrect && mine ? 'Your answer' : option.isCorrect ? 'Correct answer' : 'Your answer'}
                  </span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </li>
  )
}
