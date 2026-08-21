/**
 * Quizzes and their per-section sessions.
 *
 * §16 schedules this for Phase 2; the minimum lands now because Phase 1's exit
 * criterion needs a join code for a student to be admitted against. The live
 * control panel, the scheduling-window warning and the projector stay in Phase 2.
 *
 * The quiz is the graded unit and one session delivers it per section (§1), so
 * this screen is organised by quiz with sessions nested inside — never a flat
 * list of sessions, which is the shape that makes cross-section standings look
 * incoherent.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { listSections } from '@data/courses.ts'
import { listPublishedVersions } from '@data/banks.ts'
import {
  createQuiz,
  createSession,
  listQuizzes,
  preflight,
  setCountsTowardStandings,
} from '@data/quizzes.ts'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Select,
} from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { DeleteWithImpact } from '../../components/DeleteWithImpact.tsx'

export function QuizzesPanel({
  courseId,
  canManage,
  canRun,
  canDelete = false,
}: {
  courseId: string
  canManage: boolean
  canRun: boolean
  canDelete?: boolean
}) {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)

  const quizzes = useQuery({ queryKey: ['quizzes', courseId], queryFn: () => listQuizzes(courseId) })
  const sections = useQuery({ queryKey: ['sections', courseId], queryFn: () => listSections(courseId) })
  const versions = useQuery({
    queryKey: ['published-versions', courseId],
    queryFn: () => listPublishedVersions(courseId),
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['quizzes', courseId] })

  const toggleCounts = useMutation({
    mutationFn: (input: { quizId: string; counts: boolean }) =>
      setCountsTowardStandings(input.quizId, input.counts),
    onSuccess: () => void invalidate(),
  })

  const openSession = useMutation({
    mutationFn: (input: { quizId: string; sectionId: string }) => createSession(input),
    onSuccess: () => void invalidate(),
  })

  if (quizzes.isLoading || sections.isLoading || versions.isLoading) return <LoadingScreen />

  const sectionList = sections.data ?? []
  const versionList = versions.data ?? []

  return (
    <div className="space-y-4">
      <Card
        title="Quizzes"
        description="A quiz binds one published bank version, and every section takes that same version."
        actions={
          canManage && !creating ? (
            <Button
              size="sm"
              variant="primary"
              disabled={versionList.length === 0 || sectionList.length === 0}
              onClick={() => setCreating(true)}
            >
              New quiz
            </Button>
          ) : null
        }
      >
        {versionList.length === 0 && (
          <div className="px-5 py-4">
            <Notice tone="warn" title="No published bank versions yet">
              A quiz has to bind a published version. Author a bank, then publish it.
            </Notice>
          </div>
        )}

        {(quizzes.data ?? []).length === 0 ? (
          <EmptyState title="No quizzes yet">
            Each quiz is one graded unit. Every student has exactly one slot per quiz, filled by their
            own section's delivery.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {(quizzes.data ?? []).map((quiz) => {
              const missing = sectionList.filter(
                (s) => !quiz.sessions.some((session) => session.sectionId === s.id),
              )

              return (
                <li key={quiz.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-medium">{quiz.title}</h3>
                      <p className="mt-0.5 text-sm text-ink-muted">
                        {quiz.scheduledFor
                          ? new Date(quiz.scheduledFor).toLocaleString()
                          : 'Not scheduled'}
                        {' · '}
                        {quiz.sessions.length} of {sectionList.length} section
                        {sectionList.length === 1 ? '' : 's'} opened
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!quiz.countsTowardStandings && <Badge tone="warn">Excluded</Badge>}
                      <Badge tone={quiz.state === 'complete' ? 'good' : 'neutral'}>
                        {quiz.state.replace('_', ' ')}
                      </Badge>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {quiz.sessions.map((session) => {
                      const finished = session.state === 'ENDED' || session.state === 'ABANDONED'
                      return (
                        <Link
                          key={session.id}
                          to={`/admin/sessions/${session.id}`}
                          className={[
                            'flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors',
                            finished
                              ? 'border-line text-ink-muted hover:bg-surface-sunken'
                              : 'border-accent/40 bg-accent-wash text-accent hover:bg-accent-wash/70',
                          ].join(' ')}
                        >
                          <span className="font-medium">{session.sectionName}</span>
                          <code className="tabular rounded bg-surface px-1.5 py-0.5 font-mono text-xs tracking-widest">
                            {session.joinCode}
                          </code>
                          <span className="text-xs opacity-70">
                            {session.state.replace(/_/g, ' ').toLowerCase()}
                          </span>
                        </Link>
                      )
                    })}

                    {canRun &&
                      missing.map((section) => (
                        <OpenSessionButton
                          key={section.id}
                          quizId={quiz.id}
                          section={section}
                          busy={
                            openSession.isPending &&
                            openSession.variables?.sectionId === section.id
                          }
                          onOpen={() => openSession.mutate({ quizId: quiz.id, sectionId: section.id })}
                        />
                      ))}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <Link
                      to={`/admin/quizzes/${quiz.id}/analytics`}
                      className="text-sm text-accent hover:underline"
                    >
                      Section comparison
                    </Link>
                    {canDelete && (
                      <DeleteWithImpact
                        target="quiz"
                        id={quiz.id}
                        label={quiz.title}
                        onDone={() => void invalidate()}
                      />
                    )}
                  </div>

                  {canManage && (
                    <label className="mt-3 flex items-center gap-2 text-sm text-ink-muted">
                      <input
                        type="checkbox"
                        checked={quiz.countsTowardStandings}
                        onChange={(e) =>
                          toggleCounts.mutate({ quizId: quiz.id, counts: e.target.checked })
                        }
                        className="rounded border-line-strong"
                      />
                      Counts toward course standings
                      <span className="text-xs text-ink-faint">
                        (all sections at once — excluding one delivery would corrupt the comparison)
                      </span>
                    </label>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      {openSession.error && <Notice tone="bad">{(openSession.error as Error).message}</Notice>}

      {creating && (
        <CreateQuizForm
          courseId={courseId}
          versions={versionList}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false)
            void invalidate()
          }}
        />
      )}
    </div>
  )
}

/**
 * Pre-flight runs before the session is created rather than after it fails:
 * §9.3 wants an empty roster, an empty bank, or another live session for that
 * section caught at the point of decision.
 */
function OpenSessionButton({
  quizId,
  section,
  busy,
  onOpen,
}: {
  quizId: string
  section: { id: string; name: string }
  busy: boolean
  onOpen: () => void
}) {
  const check = useQuery({
    queryKey: ['preflight', quizId, section.id],
    queryFn: () => preflight(quizId, section.id),
  })

  const problems = check.data?.problems ?? []
  const blocked = problems.length > 0

  return (
    <span className="flex items-center gap-2">
      <Button size="sm" busy={busy} disabled={blocked || check.isLoading} onClick={onOpen}>
        Open {section.name}
      </Button>
      {blocked && (
        <span className="text-xs text-warn" title={problems.join(', ')}>
          {explainPreflight(problems[0]!)}
        </span>
      )}
    </span>
  )
}

function explainPreflight(code: string): string {
  switch (code) {
    case 'ERR_EMPTY_ROSTER':
      return 'no students in this section'
    case 'ERR_EMPTY_BANK':
      return 'the bound version has no questions'
    case 'ERR_SECTION_ALREADY_LIVE':
      return 'this section already has a live session'
    case 'ERR_FORBIDDEN':
      return 'needs the run_sessions capability'
    default:
      return code
  }
}

function CreateQuizForm({
  courseId,
  versions,
  onClose,
  onDone,
}: {
  courseId: string
  versions: Array<{ id: string; label: string; questionCount: number }>
  onClose: () => void
  onDone: () => void
}) {
  const [title, setTitle] = useState('')
  const [bankVersionId, setBankVersionId] = useState(versions[0]?.id ?? '')
  const [scheduledFor, setScheduledFor] = useState('')

  const create = useMutation({
    mutationFn: () =>
      createQuiz({
        courseId,
        title: title.trim(),
        bankVersionId,
        scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : null,
      }),
    onSuccess: onDone,
  })

  return (
    <Card
      title="New quiz"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Quiz 3"
              autoFocus
            />
          </Field>
          <Field label="Scheduled for (optional)">
            <Input
              type="datetime-local"
              value={scheduledFor}
              onChange={(e) => setScheduledFor(e.target.value)}
            />
          </Field>
        </div>

        <Field
          label="Bank version"
          hint="Every section takes this same version, which is what keeps their results comparable."
        >
          <Select value={bankVersionId} onChange={(e) => setBankVersionId(e.target.value)}>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} — {v.questionCount} question{v.questionCount === 1 ? '' : 's'}
              </option>
            ))}
          </Select>
        </Field>

        {create.error && <Notice tone="bad">{(create.error as Error).message}</Notice>}

        <div className="flex gap-2">
          <Button
            variant="primary"
            busy={create.isPending}
            disabled={!title.trim() || !bankVersionId}
            onClick={() => create.mutate()}
          >
            Create quiz
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  )
}
