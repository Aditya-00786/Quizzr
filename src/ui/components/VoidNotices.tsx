/**
 * Notices about voids a TA made (PRD §6.6).
 *
 * "TA voids take effect immediately, notify owner and co-instructors, and are
 * reversible by them. Immediate-but-visible-and-reversible buys operational
 * speed without an unaccountable mark change."
 *
 * The visible half is this component. It shows on the course workspace and the
 * live control panel, and stays until someone with manage_course dismisses it —
 * a notice that clears itself is a notice nobody has necessarily read.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { acknowledge, listUnacknowledged } from '@data/voids.ts'
import { Button, Notice } from './primitives.tsx'
import { useAuth } from '../auth/AuthProvider.tsx'

export function VoidNotices({ courseId }: { courseId: string }) {
  const { identity } = useAuth()
  const queryClient = useQueryClient()

  const notices = useQuery({
    queryKey: ['staff-notifications', courseId],
    queryFn: () => listUnacknowledged(courseId),
    refetchInterval: 15_000,
  })

  const dismiss = useMutation({
    mutationFn: (id: string) => acknowledge(id, identity!.userId),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ['staff-notifications', courseId] }),
  })

  const items = (notices.data ?? []).filter((n) => n.kind === 'ta_void' || n.kind === 'ta_unvoid')
  if (items.length === 0) return null

  return (
    <div className="mb-4 space-y-2">
      {items.map((notice) => (
        <Notice
          key={notice.id}
          tone="warn"
          title={
            notice.kind === 'ta_void'
              ? 'A TA voided a question'
              : 'A TA reversed a void'
          }
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p>
                <span className="font-mono text-xs">{notice.payload.actorEmail}</span>
                {notice.payload.reason && <> — “{notice.payload.reason}”</>}
              </p>
              <p className="mt-1 text-xs">
                {new Date(notice.createdAt).toLocaleString()}
                {notice.payload.propagatedTo !== undefined &&
                  ` · applied to ${notice.payload.propagatedTo} ${
                    notice.payload.propagatedTo === 1 ? 'delivery' : 'deliveries'
                  }`}
              </p>
              <p className="mt-1 text-xs">
                Marks have already changed for everyone who sat it. You can reverse this.
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {notice.payload.sessionId && (
                <a
                  href={`/admin/sessions/${notice.payload.sessionId}/results`}
                  className="inline-flex h-9 items-center border-[3px] border-ink px-3.5 text-[12px] font-bold uppercase tracking-[0.14em] hover:bg-ink hover:text-paper"
                >
                  Review
                </a>
              )}
              <Button size="sm" variant="ghost" onClick={() => dismiss.mutate(notice.id)}>
                Dismiss
              </Button>
            </div>
          </div>
        </Notice>
      ))}
    </div>
  )
}
