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
  PageHeader,
} from '../components/primitives.tsx'
import { AdminShell } from '../components/AdminShell.tsx'
import { Lamp } from '../components/board.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'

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
      <PageHeader
        title="Courses"
        actions={
          !creating &&
          mayCreate.data && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              New course
            </Button>
          )
        }
      >
        Courses you own, co-teach, or assist.
      </PageHeader>

      {courses.error && (
        <Notice tone="bad" title="Could not load courses" className="mb-4">
          {(courses.error as Error).message}
        </Notice>
      )}

      {creating && (
        <CreateCourseForm
          busy={create.isPending}
          error={create.error ? (create.error as Error).message : null}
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
        // A departure board, not a grid of tiles: one ruled row per course, the
        // code lit on the left the way a board lists a train number, and the
        // columns lining up so twelve courses can be compared at a glance.
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[11rem,1fr,8rem,6rem,6rem,11rem] gap-4 border-b border-line px-5 py-2.5 md:grid">
            <span className="board-label">Code</span>
            <span className="board-label">Course</span>
            <span className="board-label">Your role</span>
            <span className="board-label text-right">Sections</span>
            <span className="board-label text-right">Students</span>
            <span className="board-label">Waiting</span>
          </div>
          <ul>
            {(courses.data ?? []).map((course) => (
              <li key={course.course_id} className="border-t border-line first:border-t-0">
                <Link
                  to={`/admin/courses/${course.course_id}`}
                  className="grid grid-cols-[1fr,auto] items-center gap-x-4 gap-y-1 px-5 py-4 transition-colors hover:bg-surface-raised md:grid-cols-[11rem,1fr,8rem,6rem,6rem,11rem]"
                >
                  <span className="led whitespace-nowrap text-[20px] text-accent">{course.course_code}</span>
                  <span className="col-span-2 min-w-0 truncate font-cond text-lg font-semibold md:col-span-1">
                    {course.course_name}
                  </span>
                  <span className="text-[14px] text-ink-muted">{ROLE_LABEL[course.role]}</span>
                  <span className="text-right text-[15px]">
                    {course.section_count}
                    <span className="text-ink-faint md:hidden"> sections</span>
                  </span>
                  <span className="text-right text-[15px]">
                    {course.roster_count}
                    <span className="text-ink-faint md:hidden"> students</span>
                  </span>
                  <span className="col-span-2 md:col-span-1">
                    {course.pending_requests > 0 ? (
                      <span className="inline-flex items-center gap-2 text-[14px] text-accent">
                        <Lamp on />
                        {course.pending_requests} access{' '}
                        {course.pending_requests === 1 ? 'request' : 'requests'}
                      </span>
                    ) : (
                      <span className="hidden text-[14px] text-ink-faint md:inline">None</span>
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
