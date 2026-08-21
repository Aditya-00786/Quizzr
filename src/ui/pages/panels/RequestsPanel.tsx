/**
 * The access-request queue (PRD §3.5.2).
 *
 * Each request shows the requester's email, Google display name, submitted BITS
 * ID and note, timestamp, and the top three suggested roster matches with
 * scores. Four actions: bind, add as new, decline, decline and block.
 *
 * The scores are an aid, never an authority. A name match grants nothing on its
 * own — Google display names are user-editable, so a student outside the roster
 * could set theirs to match a classmate. Every binding is confirmed by a human,
 * which is why the suggestion rows are buttons rather than a preselected default.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  approveAsNewEntry,
  approveByBinding,
  declineRequest,
  listPendingRequests,
  type PendingRequest,
} from '@data/accessRequests.ts'
import { listSections } from '@data/courses.ts'
import type { MatchSuggestion } from '@core/nameMatch.ts'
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

export function RequestsPanel({ courseId }: { courseId: string }) {
  const queryClient = useQueryClient()

  const requests = useQuery({
    queryKey: ['access-requests', courseId],
    queryFn: () => listPendingRequests(courseId),
    // §13 budgets 3s from submission to the staff badge updating.
    refetchInterval: 5_000,
  })

  const sections = useQuery({
    queryKey: ['sections', courseId],
    queryFn: () => listSections(courseId),
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['access-requests', courseId] })
    void queryClient.invalidateQueries({ queryKey: ['pending-count', courseId] })
    void queryClient.invalidateQueries({ queryKey: ['roster', courseId] })
  }

  if (requests.isLoading || sections.isLoading) return <LoadingScreen />

  if (requests.error) {
    return (
      <Notice tone="bad" title="Could not load requests">
        {(requests.error as Error).message}
      </Notice>
    )
  }

  const items = requests.data ?? []

  if (items.length === 0) {
    return (
      <Card>
        <EmptyState title="No pending requests">
          When a student with a campus account isn't on the roster, they can request access from
          their phone and it appears here. You can admit them mid-quiz.
        </EmptyState>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Notice tone="neutral">
        Approving writes the student's email onto a roster row — it decides who is graded, so it is
        audited and reversible. Names are shown to help you recognise the student; they never grant
        access on their own.
      </Notice>

      {items.map((request) => (
        <RequestCard
          key={request.requestId}
          courseId={courseId}
          request={request}
          sections={sections.data ?? []}
          onResolved={invalidate}
        />
      ))}
    </div>
  )
}

function RequestCard({
  courseId,
  request,
  sections,
  onResolved,
}: {
  courseId: string
  request: PendingRequest
  sections: Array<{ id: string; name: string }>
  onResolved: () => void
}) {
  const [panel, setPanel] = useState<'none' | 'new' | 'decline'>('none')

  const bind = useMutation({
    mutationFn: (rosterId: string) =>
      approveByBinding({ courseId, requestId: request.requestId, rosterId }),
    onSuccess: onResolved,
  })

  const addNew = useMutation({
    mutationFn: (input: { sectionId: string; studentName: string; bitsId: string }) =>
      approveAsNewEntry({
        courseId,
        requestId: request.requestId,
        sectionId: input.sectionId,
        ...(input.studentName ? { studentName: input.studentName } : {}),
        ...(input.bitsId ? { bitsId: input.bitsId } : {}),
      }),
    onSuccess: onResolved,
  })

  const decline = useMutation({
    mutationFn: (input: { reason: string; block: boolean }) =>
      declineRequest({
        courseId,
        requestId: request.requestId,
        ...(input.reason ? { declineReason: input.reason } : {}),
        block: input.block,
      }),
    onSuccess: onResolved,
  })

  const error = bind.error ?? addNew.error ?? decline.error
  const busy = bind.isPending || addNew.isPending || decline.isPending

  return (
    <Card>
      <div className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-sm">{request.requesterEmail}</p>
            <p className="mt-0.5 text-sm text-ink-muted">
              {request.requesterDisplayName ?? 'No Google name'}
              {request.submittedBitsId && (
                <>
                  {' · '}
                  <span className="font-mono text-xs">{request.submittedBitsId}</span>
                </>
              )}
            </p>
          </div>
          <span className="text-xs text-ink-faint">
            {new Date(request.createdAt).toLocaleString()}
          </span>
        </div>

        {request.note && (
          <p className="mt-3 border-l-2 border-line pl-3 text-sm text-ink-muted">{request.note}</p>
        )}

        {request.requesterIsStaff && (
          <Notice tone="bad" title="This account holds a staff role" className="mt-3">
            A person cannot be both staff and a graded student on the same course (§3.2), so this
            cannot be approved. Remove their staff role first, or decline.
          </Notice>
        )}
      </div>

      {panel === 'none' && (
        <div className="px-5 py-4">
          <p className="mb-3 text-xs font-medium uppercase tracking-wide text-ink-faint">
            Suggested matches
          </p>

          {request.suggestions.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No unbound roster rows to match against — every row has already been confirmed.
            </p>
          ) : (
            <ul className="space-y-2">
              {request.suggestions.map((suggestion) => (
                <li key={suggestion.rosterId}>
                  <SuggestionRow
                    suggestion={suggestion}
                    disabled={busy || request.requesterIsStaff}
                    onBind={() => bind.mutate(suggestion.rosterId)}
                  />
                </li>
              ))}
            </ul>
          )}

          {error && (
            <Notice tone="bad" className="mt-3">
              {(error as Error).message}
            </Notice>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setPanel('new')} disabled={request.requesterIsStaff}>
              Add as a new student
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPanel('decline')}>
              Decline
            </Button>
          </div>
        </div>
      )}

      {panel === 'new' && (
        <div className="space-y-4 px-5 py-4">
          <p className="text-sm text-ink-muted">
            For a student genuinely missing from the roster. They will hold zeros for any quiz that
            already ran, exactly like an absence.
          </p>
          <AddAsNewForm
            sections={sections}
            defaultName={request.requesterDisplayName ?? ''}
            defaultBitsId={request.submittedBitsId ?? ''}
            busy={addNew.isPending}
            onCancel={() => setPanel('none')}
            onSubmit={(input) => addNew.mutate(input)}
          />
          {addNew.error && <Notice tone="bad">{(addNew.error as Error).message}</Notice>}
        </div>
      )}

      {panel === 'decline' && (
        <DeclineForm
          busy={decline.isPending}
          onCancel={() => setPanel('none')}
          onSubmit={(reason, block) => decline.mutate({ reason, block })}
        />
      )}
    </Card>
  )
}

function SuggestionRow({
  suggestion,
  disabled,
  onBind,
}: {
  suggestion: MatchSuggestion
  disabled: boolean
  onBind: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{suggestion.studentName}</p>
        <p className="mt-0.5 text-xs text-ink-muted">
          {suggestion.sectionName}
          {suggestion.bitsId && (
            <>
              {' · '}
              <span className="font-mono">{suggestion.bitsId}</span>
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {/* Both scores are shown, not a single blended number: an exact serial
            match with a poor name match is a very different situation from the
            reverse, and the instructor is the one who can tell them apart. */}
        <span className="flex gap-1.5">
          <Badge tone={suggestion.serialScore >= 0.85 ? 'good' : 'neutral'} className="tabular">
            ID {Math.round(suggestion.serialScore * 100)}%
          </Badge>
          <Badge tone={suggestion.nameScore >= 0.85 ? 'good' : 'neutral'} className="tabular">
            name {Math.round(suggestion.nameScore * 100)}%
          </Badge>
        </span>
        <Button size="sm" variant="primary" disabled={disabled} onClick={onBind}>
          Bind
        </Button>
      </div>
    </div>
  )
}

function AddAsNewForm({
  sections,
  defaultName,
  defaultBitsId,
  busy,
  onCancel,
  onSubmit,
}: {
  sections: Array<{ id: string; name: string }>
  defaultName: string
  defaultBitsId: string
  busy: boolean
  onCancel: () => void
  onSubmit: (input: { sectionId: string; studentName: string; bitsId: string }) => void
}) {
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '')
  const [studentName, setStudentName] = useState(defaultName)
  const [bitsId, setBitsId] = useState(defaultBitsId)

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Section">
          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Name">
          <Input value={studentName} onChange={(e) => setStudentName(e.target.value)} />
        </Field>
        <Field label="BITS ID">
          <Input value={bitsId} onChange={(e) => setBitsId(e.target.value.toUpperCase())} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button
          variant="primary"
          busy={busy}
          disabled={!sectionId || !studentName.trim()}
          onClick={() => onSubmit({ sectionId, studentName: studentName.trim(), bitsId: bitsId.trim() })}
        >
          Add and admit
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Back
        </Button>
      </div>
    </>
  )
}

function DeclineForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean
  onCancel: () => void
  onSubmit: (reason: string, block: boolean) => void
}) {
  const [reason, setReason] = useState('')

  return (
    <div className="space-y-4 px-5 py-4">
      <Field label="Reason (optional)" hint="Shown to the student on their phone">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Not enrolled in this course"
          autoFocus
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" busy={busy} onClick={() => onSubmit(reason.trim(), false)}>
          Decline
        </Button>
        <Button variant="danger" busy={busy} onClick={() => onSubmit(reason.trim(), true)}>
          Decline and block
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Back
        </Button>
      </div>
      <p className="text-xs text-ink-faint">
        Blocking stops further requests from this account for this course. Declined and blocked
        requests are kept as the record of who was refused and why.
      </p>
    </div>
  )
}
