/**
 * Course list and creation (PRD §9.1).
 *
 * The pending-request badge surfaces here as well as on the live control panel
 * (§3.5.2), so a stuck student is visible without opening a course.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createCourse, mayCreateCourses, myCourses, type MyCourse } from '@data/courses.ts'
import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
} from '../components/primitives.tsx'
import { AdminShell } from '../components/AdminShell.tsx'
import { LetterCell, Shape } from '../components/board.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { describeError } from '../errors.ts'

const ROLE_LABEL: Record<MyCourse['role'], string> = {
  owner: 'Owner',
  co_instructor: 'Co-instructor',
  ta: 'TA',
}

export function AdminHome() {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)

  // Whether this account may create a course at all. The button is hidden
  // otherwise — not to secure anything (the RPC does that; it is callable
  // directly with any token) but so the screen stops offering an action that
  // would only ever fail.
  const mayCreate = useQuery({
    queryKey: ['may-create-courses'],
    queryFn: mayCreateCourses,
  })

  const courses = useQuery({ queryKey: ['my-courses'], queryFn: myCourses })

  const create = useMutation({
    mutationFn: createCourse,
    onSuccess: () => {
      setCreating(false)
      void queryClient.invalidateQueries({ queryKey: ['my-courses'] })
    },
  })

  if (courses.isLoading || mayCreate.isLoading) {
    return (
      <AdminShell>
        <LoadingScreen />
      </AdminShell>
    )
  }

  return (
    <AdminShell>
      {/* The one big heading in the admin, with its yellow disc: this is the
          front door. Every other page uses the standard header. */}
      <header className="relative mb-12 flex flex-wrap items-end justify-between gap-6 pt-4">
        <Shape kind="circle" colour="yellow" size={180} className="absolute -top-6 right-0 hidden md:block" />
        <div className="relative">
          <h1 className="display text-[64px] sm:text-[96px]">Courses</h1>
          <p className="mt-4 text-[16px] text-ink-muted">Courses you own, co-teach, or assist.</p>
        </div>
        {!creating && mayCreate.data && (
          <Button variant="primary" className="relative md:mr-[232px]" onClick={() => setCreating(true)}>
            New course
          </Button>
        )}
      </header>

      {courses.error && (
        <Notice tone="bad" title="Could not load courses" className="mb-4">
          {describeError(courses.error)}
        </Notice>
      )}

      {creating && (
        <CreateCourseForm
          busy={create.isPending}
          error={create.error ? describeError(create.error) : null}
          onCancel={() => setCreating(false)}
          onSubmit={(input) => create.mutate(input)}
        />
      )}

      {(courses.data ?? []).length === 0 && !creating ? (
        <Card>
          {/* Reaching here means RequireStaff let them through, so this is a
              real staff member with nothing set up yet — never a student. */}
          <EmptyState
            title="No courses yet"
            action={
              mayCreate.data ? (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  Create your first course
                </Button>
              ) : undefined
            }
          >
            A course holds sections, question banks and quizzes. Students belong to a section, not to
            the course.
          </EmptyState>
        </Card>
      ) : (
        // Rows, not a grid of tiles: one heavy-ruled row per course, its shape
        // and code on the left, and the columns lining up so twelve courses can
        // be compared at a glance.
        <div>
          <div className="hidden grid-cols-[11rem,1fr,8rem,6rem,6rem,13rem] gap-4 pb-2.5 md:grid">
            <span className="board-label">Code</span>
            <span className="board-label">Course</span>
            <span className="board-label text-center">Your role</span>
            <span className="board-label text-center">Sections</span>
            <span className="board-label text-center">Students</span>
            <span className="board-label">Waiting</span>
          </div>
          <ul className="border-b-[3px] border-ink">
            {(courses.data ?? []).map((course, i) => (
              <li key={course.course_id} className="border-t-[3px] border-ink">
                <Link
                  to={`/admin/courses/${course.course_id}`}
                  className="grid grid-cols-[1fr,auto] items-center gap-x-4 gap-y-1.5 px-1 py-5 transition-colors duration-150 hover:bg-surface-raised md:min-h-[84px] md:grid-cols-[11rem,1fr,8rem,6rem,6rem,13rem] md:py-3"
                >
                  <span className="flex items-center gap-3">
                    <LetterCell letter={'ABC'[i % 3]!} state="chosen" size="sm" />
                    <span className="whitespace-nowrap text-[17px] font-bold">{course.course_code}</span>
                  </span>
                  <span className="col-span-2 min-w-0 text-[22px] font-bold leading-tight md:col-span-1">
                    {course.course_name}
                  </span>
                  <span className="text-[15px] text-ink-muted md:text-center">{ROLE_LABEL[course.role]}</span>
                  <span className="text-right md:text-center">
                    <span className="led text-[26px]">{course.section_count}</span>
                    <span className="text-[14px] text-ink-muted md:hidden"> sections</span>
                  </span>
                  <span className="text-right md:text-center">
                    <span className="led text-[26px]">{course.roster_count}</span>
                    <span className="text-[14px] text-ink-muted md:hidden"> students</span>
                  </span>
                  <span className="col-span-2 md:col-span-1 md:pl-6">
                    {course.pending_requests > 0 ? (
                      <span className="inline-flex items-center bg-warn-fill px-2.5 py-1 text-[14px] font-bold text-ink">
                        {course.pending_requests} access{' '}
                        {course.pending_requests === 1 ? 'request' : 'requests'}
                      </span>
                    ) : (
                      <span className="hidden text-[15px] text-ink-muted md:inline">—</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AdminShell>
  )
}

function CreateCourseForm({
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  busy: boolean
  error: string | null
  onCancel: () => void
  onSubmit: (input: { courseCode: string; courseName: string }) => void
}) {
  const [courseCode, setCourseCode] = useState('')
  const [courseName, setCourseName] = useState('')

  return (
    <Card title="New course" className="mb-6">
      <div className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Course code" hint="Used in export filenames">
            <Input
              value={courseCode}
              onChange={(e) => setCourseCode(e.target.value)}
              placeholder="CS F214"
              autoFocus
            />
          </Field>
          <Field label="Course name">
            <Input
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              placeholder="Logic in Computer Science"
            />
          </Field>
        </div>

        {error && <Notice tone="bad">{error}</Notice>}

        <div className="flex gap-2">
          <Button
            variant="primary"
            busy={busy}
            disabled={!courseCode.trim() || !courseName.trim()}
            onClick={() => onSubmit({ courseCode: courseCode.trim(), courseName: courseName.trim() })}
          >
            Create course
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  )
}
