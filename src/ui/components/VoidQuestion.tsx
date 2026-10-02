/**
 * Void / un-void a question (PRD §6.6, §9.4).
 *
 * The reason field is required, and the cross-section prompt defaults to
 * applying everywhere — a bad question is bad in every room, and leaving it live
 * in one section breaks the comparability combined standings depend on.
 * Declining is offered because §6.6 allows it, and the decision is recorded
 * either way.
 */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { countSiblingDeliveries, unvoidQuestion, voidQuestion } from '@data/voids.ts'
import { Button, Field, Input, Notice } from './primitives.tsx'
import { describeError, describeFailure } from '../errors.ts'

export function VoidQuestion({
  sessionId,
  quizId,
  questionId,
  questionNumber,
  isVoided,
  canReverse,
  onDone,
}: {
  sessionId: string
  quizId: string
  questionId: string
  questionNumber: number
  isVoided: boolean
  /** manage_course — a TA's void is reversible by owners and co-instructors. */
  canReverse: boolean
  onDone: () => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [propagate, setPropagate] = useState(true)

  const siblings = useQuery({
    queryKey: ['sibling-deliveries', quizId, sessionId],
    queryFn: () => countSiblingDeliveries(quizId, sessionId),
    enabled: open,
  })

  const act = useMutation({
    mutationFn: () =>
      isVoided
        ? unvoidQuestion({ sessionId, questionId, propagate })
        : voidQuestion({ sessionId, questionId, reason: reason.trim(), propagate }),
    onSuccess: (result) => {
      if (result.ok) {
        setOpen(false)
        setReason('')
        onDone()
      }
    },
  })

  if (!open) {
    if (isVoided && !canReverse) {
      return (
        <span className="text-xs text-ink-faint">
          Voided — an owner or co-instructor can reverse it
        </span>
      )
    }
    return (
      <Button size="sm" variant={isVoided ? 'secondary' : 'danger'} onClick={() => setOpen(true)}>
        {isVoided ? 'Un-void question' : 'Void question'}
      </Button>
    )
  }

  const others = siblings.data ?? 0
  const failed = act.data && !act.data.ok ? act.data : null

  return (
    <div className="w-full space-y-3 border-t-[6px] border-ink bg-surface-raised p-4">
      <p className="text-sm font-medium">
        {isVoided ? 'Un-void' : 'Void'} question {questionNumber}
      </p>

      {!isVoided && (
        <>
          <Notice tone="warn" title="This changes marks for everyone who sat it">
            The question stops counting in correct totals, points, time and the number of questions
            marks are out of. Students see it as voided in their own results.
          </Notice>
          <Field label="Reason" hint="Recorded in the audit log and shown to staff">
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Option B was also correct"
              autoFocus
            />
          </Field>
        </>
      )}

      {others > 0 && (
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={propagate}
            onChange={(e) => setPropagate(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded-none border-2 border-ink"
          />
          <span>
            <span className="font-medium">
              Apply to all {others + 1} deliveries of this quiz
            </span>
            <span className="mt-0.5 block text-ink-muted">
              Every section takes the same questions. Voiding in only one section makes the sections
              incomparable, which is what combined standings rely on. Unticking this is recorded.
            </span>
          </span>
        </label>
      )}

      {failed && (
        <Notice tone="bad" title="Not applied">
          {describeFailure(failed)}
        </Notice>
      )}
      {act.error && <Notice tone="bad">{describeError(act.error)}</Notice>}

      <div className="flex gap-2">
        <Button
          variant="danger"
          busy={act.isPending}
          disabled={!isVoided && reason.trim().length === 0}
          onClick={() => act.mutate()}
        >
          {isVoided ? 'Un-void and recompute' : 'Void and recompute'}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
