/**
 * Deletion with an impact preview (PRD §10, test 46).
 *
 * "Deleting a quiz or session retroactively changes standings. The confirmation
 * dialog shows how many students' standing would shift and how many cross the
 * cutoff, before committing."
 *
 * The preview is fetched before the confirm button is even enabled, because the
 * number of students crossing the cutoff is the whole reason for the pause. A
 * dialog that says "are you sure?" without it is a dialog that gets clicked
 * through.
 */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { previewDeletion, restoreDeleted, softDelete } from '@data/standings.ts'
import { Button, Field, Input, Notice } from './primitives.tsx'
import { describeError, describeFailure } from '../errors.ts'

export function DeleteWithImpact({
  target,
  id,
  label,
  courseCode,
  isDeleted,
  onDone,
}: {
  target: 'session' | 'quiz' | 'course'
  id: string
  label: string
  /** Required for a course: §10 wants the code typed back. */
  courseCode?: string
  isDeleted?: boolean
  onDone: () => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')

  const impact = useQuery({
    queryKey: ['delete-impact', target, id],
    queryFn: () => previewDeletion({ target, id }),
    enabled: open && !isDeleted,
  })

  const remove = useMutation({
    mutationFn: () =>
      softDelete({
        target,
        id,
        reason: reason.trim(),
        ...(target === 'course' ? { typedConfirmation: typed.trim() } : {}),
      }),
    onSuccess: (result) => {
      if (result.ok) {
        setOpen(false)
        setReason('')
        setTyped('')
        onDone()
      }
    },
  })

  const restore = useMutation({
    mutationFn: () => restoreDeleted({ target, id }),
    onSuccess: onDone,
  })

  if (isDeleted) {
    return (
      <div className="flex items-center gap-2">
        <span className="bg-warn-wash px-2 py-0.5 text-[12px] font-bold uppercase tracking-[0.12em] text-ink">Deleted — recoverable for 30 days</span>
        <Button size="sm" busy={restore.isPending} onClick={() => restore.mutate()}>
          Restore
        </Button>
      </div>
    )
  }

  if (!open) {
    return (
      <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
        Delete {target}
      </Button>
    )
  }

  const data = impact.data
  const shifted = data?.studentsShifted ?? 0
  const crossing = data?.studentsCrossingCutoff ?? 0
  const confirmDisabled =
    reason.trim().length === 0 ||
    impact.isLoading ||
    (target === 'course' && typed.trim() !== courseCode)

  return (
    <div className="w-full space-y-3 border-t-[6px] border-bad bg-bad-wash p-4">
      <p className="text-[15px] font-extrabold uppercase tracking-[0.04em]">Delete {label}?</p>

      {impact.isLoading && <p className="text-sm text-ink-muted">Working out the impact…</p>}

      {data?.ok && (
        <Notice
          tone={crossing > 0 ? 'bad' : shifted > 0 ? 'warn' : 'neutral'}
          title={
            crossing > 0
              ? `${crossing} student${crossing === 1 ? '' : 's'} would cross the bonus cutoff`
              : shifted > 0
                ? `${shifted} student${shifted === 1 ? '' : 's'} would change position`
                : 'No standings would change'
          }
        >
          <p>
            {shifted} of the course's students shift position
            {data.cutoffTopN !== null && data.cutoffTopN !== undefined
              ? `, and ${crossing} move across the top-${data.cutoffTopN} line`
              : ''}
            . {data.eligibleQuizzesAfter} quiz
            {data.eligibleQuizzesAfter === 1 ? '' : 'zes'} would still count.
          </p>
          {data.leavesQuizIncomplete && (
            <p className="mt-1.5">
              This leaves the quiz incomplete for the other sections. Excluding the whole quiz from
              standings is usually what you want instead — it keeps the sections comparable.
            </p>
          )}
        </Notice>
      )}

      {data && !data.ok && <Notice tone="bad">{describeFailure(data)}</Notice>}

      <Field label="Reason" hint="Recorded in the audit log">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Question set was leaked"
          autoFocus
        />
      </Field>

      {target === 'course' && (
        <Field
          label={`Type ${courseCode} to confirm`}
          hint="Deleting a course cascades to every section, quiz and result"
        >
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Field>
      )}

      <p className="text-xs text-ink-muted">
        This is a soft delete: the data stays for 30 days and can be restored. Standings are
        recomputed immediately.
      </p>

      {remove.data && !remove.data.ok && (
        <Notice tone="bad">{describeFailure(remove.data)}</Notice>
      )}
      {remove.error && <Notice tone="bad">{describeError(remove.error)}</Notice>}

      <div className="flex gap-2">
        <Button
          variant="danger"
          busy={remove.isPending}
          disabled={confirmDisabled}
          onClick={() => remove.mutate()}
        >
          Delete and recompute
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
