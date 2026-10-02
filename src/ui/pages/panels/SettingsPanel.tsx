/**
 * Course settings (PRD §9.1, §6.3, §6.4, §7.4).
 *
 * Two settings need explanation at the point of use, not in documentation:
 *
 *   drop_lowest_n         is in practice an absence-tolerance dial, because
 *                         zeros sort lowest and get consumed first (§6.4).
 *   standings_visibility  'live' shows a provisional board that voids and
 *                         settings changes will move in public (§7.4).
 */

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getCourseSettings, updateCourseSettings, type CourseSettings } from '@data/courses.ts'
import { listQuizzes } from '@data/quizzes.ts'
import { validateDropLowestN } from '@core/standings.ts'
import { Button, Card, Field, Input, Notice, Select } from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { describeError } from '../../errors.ts'

export function SettingsPanel({ courseId }: { courseId: string }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<CourseSettings | null>(null)

  const settings = useQuery({
    queryKey: ['settings', courseId],
    queryFn: () => getCourseSettings(courseId),
  })

  const quizzes = useQuery({
    queryKey: ['quizzes', courseId],
    queryFn: () => listQuizzes(courseId),
  })

  useEffect(() => {
    if (settings.data && !draft) setDraft(settings.data)
  }, [settings.data, draft])

  const save = useMutation({
    mutationFn: (patch: Partial<CourseSettings>) => updateCourseSettings(courseId, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings', courseId] })
    },
  })

  if (settings.isLoading || !draft) return <LoadingScreen />

  const eligibleQuizCount = (quizzes.data ?? []).filter((q) => q.countsTowardStandings).length
  const dropCheck = validateDropLowestN(draft.dropLowestN, eligibleQuizCount)
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.data)

  return (
    <div className="space-y-4">
      <Card title="Per-quiz marks" description="The number a student can contest. Speed is ignored entirely.">
        <div className="space-y-4 p-5">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={draft.perQuizMarksEnabled}
              onChange={(e) => setDraft({ ...draft, perQuizMarksEnabled: e.target.checked })}
              className="mt-0.5 border-line-strong"
            />
            <span className="text-sm">
              <span className="font-medium">Award marks per quiz</span>
              <span className="mt-0.5 block text-ink-muted">
                Marks are the correct count, or scaled to a maximum if you set one below.
              </span>
            </span>
          </label>

          {draft.perQuizMarksEnabled && (
            <Field
              label="Maximum marks per quiz"
              hint="Leave empty to use the raw correct count — 7 right out of 10 scores 7."
            >
              <Input
                type="number"
                min={0}
                step="0.5"
                value={draft.perQuizMaxMarks ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    perQuizMaxMarks: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="max-w-40"
              />
            </Field>
          )}
        </div>
      </Card>

      <Card
        title="Cumulative standing"
        description="Ranked by total correct answers, then by points, then by mean rank — all computed over retained quizzes only."
      >
        <div className="space-y-4 p-5">
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={draft.cumulativeBonusEnabled}
              onChange={(e) => setDraft({ ...draft, cumulativeBonusEnabled: e.target.checked })}
              className="mt-0.5 border-line-strong"
            />
            <span className="text-sm">
              <span className="font-medium">Use the standing for bonus marks</span>
              <span className="mt-0.5 block text-ink-muted">
                The platform publishes the ranking and marks the cutoff. It does not compute the
                bonus — you award it.
              </span>
            </span>
          </label>

          <Field
            label="Drop lowest N quizzes"
            hint="In practice an absence-tolerance dial: zeros sort lowest, so missed quizzes are dropped before bad performances."
            error={!dropCheck.ok && eligibleQuizCount > 0 ? `Must be below the ${eligibleQuizCount} quizzes that count toward standings.` : null}
          >
            <Input
              type="number"
              min={0}
              value={draft.dropLowestN}
              onChange={(e) => setDraft({ ...draft, dropLowestN: Number(e.target.value) })}
              className="max-w-40"
            />
          </Field>

          {draft.dropLowestN !== settings.data?.dropLowestN && (
            <Notice tone="warn" title="Changing this reorders published standings">
              Drop-lowest is applied per student, so raising it can move students across the cutoff.
              The change is audit-logged.
            </Notice>
          )}

          <Field label="Cutoff (top N)" hint="Drawn as a line in the standings table, with near-boundary students flagged.">
            <Input
              type="number"
              min={1}
              value={draft.cutoffTopN ?? ''}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  cutoffTopN: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className="max-w-40"
            />
          </Field>
        </div>
      </Card>

      <Card title="Standings visibility">
        <div className="space-y-4 p-5">
          <Field label="Students see the standing">
            <Select
              value={draft.standingsVisibility}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  standingsVisibility: e.target.value as CourseSettings['standingsVisibility'],
                })
              }
              className="max-w-xs"
            >
              <option value="on_publish">Only when I publish</option>
              <option value="live">Live, throughout the semester</option>
            </Select>
          </Field>

          {draft.standingsVisibility === 'live' ? (
            <Notice tone="warn" title="A live board is provisional in public">
              Only quizzes every section has delivered are counted, so no section appears to have
              banked points for a quiz another hasn't sat. Voids and drop-lowest changes will still
              move ranks where students can see it.
            </Notice>
          ) : (
            <Notice tone="neutral" title="Publishing writes an immutable snapshot">
              A later void or settings change does not silently alter what students already saw.
              Re-publishing creates a new snapshot, and the change is visible to them.
            </Notice>
          )}
        </div>
      </Card>

      <Card title="Scheduling">
        <div className="p-5">
          <Field
            label="Warn if section deliveries span more than (hours)"
            hint="A longer gap gives a later section more chance to hear the questions. A warning, not a block."
          >
            <Input
              type="number"
              min={1}
              value={draft.scheduleWindowWarnHours}
              onChange={(e) => setDraft({ ...draft, scheduleWindowWarnHours: Number(e.target.value) })}
              className="max-w-40"
            />
          </Field>
        </div>
      </Card>

      {save.error && <Notice tone="bad">{describeError(save.error)}</Notice>}
      {save.isSuccess && !dirty && <Notice tone="good">Settings saved.</Notice>}

      <div className="flex items-center gap-2">
        <Button
          variant="primary"
          busy={save.isPending}
          disabled={!dirty || !dropCheck.ok}
          onClick={() => save.mutate(draft)}
        >
          Save settings
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setDraft(settings.data ?? null)}>
            Discard changes
          </Button>
        )}
      </div>
    </div>
  )
}
