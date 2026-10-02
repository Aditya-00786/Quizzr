/**
 * Sections (PRD §7.1).
 *
 * A section added mid-semester means its students hold zeros for prior quizzes,
 * so the create dialog says so and points at the two remedies — drop-lowest or
 * per-quiz exclusion. Surfacing that at the moment of the decision is cheaper
 * than explaining a standings table later.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createSection, listSections, renameSection } from '@data/courses.ts'
import { listQuizzes } from '@data/quizzes.ts'
import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Table,
} from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { describeError } from '../../errors.ts'

export function SectionsPanel({
  courseId,
  canManage,
}: {
  courseId: string
  canManage: boolean
}) {
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')

  const sections = useQuery({
    queryKey: ['sections', courseId],
    queryFn: () => listSections(courseId),
  })

  // Only needed to warn about mid-semester additions.
  const quizzes = useQuery({
    queryKey: ['quizzes', courseId],
    queryFn: () => listQuizzes(courseId),
  })

  const create = useMutation({
    mutationFn: () =>
      createSection({
        courseId,
        name: name.trim(),
        ...(note.trim() ? { timetableNote: note.trim() } : {}),
      }),
    onSuccess: () => {
      setAdding(false)
      setName('')
      setNote('')
      void queryClient.invalidateQueries({ queryKey: ['sections', courseId] })
    },
  })

  const rename = useMutation({
    mutationFn: (input: { sectionId: string; name: string }) =>
      renameSection(input.sectionId, input.name),
    onSuccess: () => {
      setRenaming(null)
      void queryClient.invalidateQueries({ queryKey: ['sections', courseId] })
    },
  })

  if (sections.isLoading) return <LoadingScreen />

  const deliveredQuizCount = (quizzes.data ?? []).filter((q) =>
    q.sessions.some((s) => s.state === 'ENDED'),
  ).length

  return (
    <div className="space-y-4">
      <Card
        title="Sections"
        description="Each section has its own roster and its own delivery of every quiz. Course standings combine them."
        actions={
          canManage && !adding ? (
            <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
              Add section
            </Button>
          ) : null
        }
      >
        {(sections.data ?? []).length === 0 ? (
          <EmptyState title="No sections yet">
            Students belong to a section, so a course needs at least one before a roster can be
            uploaded.
          </EmptyState>
        ) : (
          <Table head={['Section', 'Timetable note', 'Students', '']}>
            {(sections.data ?? []).map((section) => (
              <tr key={section.id} className="data-row">
                <td className="px-5 py-3 font-medium">
                  {renaming === section.id ? (
                    <div className="flex items-center gap-2">
                      <Input
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        className="h-8 py-1"
                        autoFocus
                      />
                      <Button
                        size="sm"
                        variant="primary"
                        busy={rename.isPending}
                        onClick={() =>
                          rename.mutate({ sectionId: section.id, name: renameValue.trim() })
                        }
                      >
                        Save
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    section.name
                  )}
                </td>
                <td className="px-5 py-3 text-ink-muted">{section.timetableNote ?? '—'}</td>
                <td className="tabular px-5 py-3">{section.rosterCount ?? 0}</td>
                <td className="px-5 py-3 text-right">
                  {canManage && renaming !== section.id && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setRenaming(section.id)
                        setRenameValue(section.name)
                      }}
                    >
                      Rename
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {adding && (
        <Card title="Add a section">
          <div className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="L1"
                  autoFocus
                />
              </Field>
              <Field label="Timetable note (optional)">
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Tue/Thu 09:00, LT-3"
                />
              </Field>
            </div>

            {deliveredQuizCount > 0 && (
              <Notice tone="warn" title={`${deliveredQuizCount} quiz${deliveredQuizCount === 1 ? '' : 'zes'} already delivered`}>
                Students added to a new section now will hold zeros for those quizzes, exactly like an
                absence. Either raise <strong>drop lowest N</strong> in settings, or exclude those
                quizzes from standings.
              </Notice>
            )}

            {create.error && <Notice tone="bad">{describeError(create.error)}</Notice>}

            <div className="flex gap-2">
              <Button
                variant="primary"
                busy={create.isPending}
                disabled={!name.trim()}
                onClick={() => create.mutate()}
              >
                Add section
              </Button>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}
