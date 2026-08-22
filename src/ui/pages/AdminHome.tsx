/**
 * Course list and creation (PRD §9.1).
 *
 * The pending-request badge surfaces here as well as on the live control panel
 * (§3.5.2), so a stuck student is visible without opening a course.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createCourse, mayCreateCourses } from '@data/courses.ts'
import { supabase } from '@data/client.ts'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  PageHeader,
} from '../components/primitives.tsx'
import { AdminShell } from '../components/AdminShell.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'

interface MyCourse {
  course_id: string
  course_code: string
  course_name: string
  role: 'owner' | 'co_instructor' | 'ta'
  section_count: number
  roster_count: number
  pending_requests: number
}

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

  const courses = useQuery({
    queryKey: ['my-courses'],
    queryFn: async (): Promise<MyCourse[]> => {
      const { data, error } = await supabase.rpc('my_courses')
      if (error) throw new Error(error.message)
      return (data ?? []) as MyCourse[]
    },
  })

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
          {mayCreate.data ? (
            <EmptyState
              title="No courses yet"
              action={
                <Button variant="primary" onClick={() => setCreating(true)}>
                  Create your first course
                </Button>
              }
            >
              A course holds sections, question banks and quizzes. Students belong to a section, not
              to the course.
            </EmptyState>
          ) : (
            /* Signed in, campus account, but on nobody's teaching staff. Saying
               so plainly beats an empty list, which reads like a fault. */
            <EmptyState title="Nothing here for this account">
              <p>
                This page is for teaching staff. You are signed in, but you are not an owner,
                co-instructor or TA on any course.
              </p>
              <p className="mt-2">
                If you are a student, go to <Link to="/" className="underline">the join page</Link>{' '}
                and enter the code on the screen. If you should have staff access, ask the course
                owner to add you.
              </p>
            </EmptyState>
          )}
        </Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {(courses.data ?? []).map((course) => (
            <li key={course.course_id}>
              <Link
                to={`/admin/courses/${course.course_id}`}
                className="block rounded-card border border-line bg-surface p-5 transition-colors hover:border-line-strong"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-ink-faint">{course.course_code}</p>
                    <h2 className="mt-0.5 truncate text-[15px] font-semibold">
                      {course.course_name}
                    </h2>
                  </div>
                  <Badge>{ROLE_LABEL[course.role]}</Badge>
                </div>
                <dl className="mt-4 flex gap-5 text-sm">
                  <div>
                    <dt className="text-xs text-ink-faint">Sections</dt>
                    <dd className="tabular font-medium">{course.section_count}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-faint">Students</dt>
                    <dd className="tabular font-medium">{course.roster_count}</dd>
                  </div>
                </dl>
                {course.pending_requests > 0 && (
                  <p className="mt-4 flex items-center gap-2 text-sm">
                    <Badge tone="accent" className="tabular">
                      {course.pending_requests}
                    </Badge>
                    <span className="text-ink-muted">
                      access {course.pending_requests === 1 ? 'request' : 'requests'} waiting
                    </span>
                  </p>
                )}
              </Link>
            </li>
          ))}
        </ul>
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
