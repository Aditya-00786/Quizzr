/**
 * Clock synchronisation and countdowns (PRD §4.4).
 *
 * Deadlines are absolute server timestamps. The client measures its offset from
 * the server and renders every countdown against
 * `deadlineAt − (clientNow + offset)`, so a phone whose clock is ten minutes
 * fast still shows a correct countdown — which is the acceptance criterion.
 *
 * Drift target is ≤ 250 ms across devices (§13), which is why the offset is
 * re-measured every 60 s rather than once at join.
 */

import { useCallback, useEffect, useState } from 'react'
import { measureServerClock, type ServerClock } from '@data/student.ts'

const RESYNC_INTERVAL_MS = 60_000

export function useServerClock(): { clock: ServerClock | null; resync: () => void } {
  const [clock, setClock] = useState<ServerClock | null>(null)

  const resync = useCallback(() => {
    void measureServerClock()
      .then(setClock)
      // A failed resync must never blank an existing offset: a stale offset is
      // far better than none, and the next tick will try again.
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    resync()
    const timer = window.setInterval(resync, RESYNC_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [resync])

  return { clock, resync }
}

/**
 * Milliseconds remaining until an absolute server deadline, ticking locally.
 *
 * Ticks at 100 ms so the displayed second changes within a tenth of a second of
 * the real boundary; the value itself is always recomputed from the deadline, so
 * a missed tick or a backgrounded tab cannot make the countdown drift.
 */
export function useCountdown(
  deadlineAt: string | null,
  clock: ServerClock | null,
): { remainingMs: number | null; expired: boolean } {
  const [remainingMs, setRemainingMs] = useState<number | null>(null)

  useEffect(() => {
    if (!deadlineAt || !clock) {
      setRemainingMs(null)
      return
    }

    const deadline = Date.parse(deadlineAt)
    const tick = () => setRemainingMs(Math.max(0, deadline - (Date.now() + clock.offsetMs)))

    tick()
    const timer = window.setInterval(tick, 100)
    return () => window.clearInterval(timer)
  }, [deadlineAt, clock])

  return { remainingMs, expired: remainingMs !== null && remainingMs <= 0 }
}

export function formatSeconds(ms: number | null): string {
  if (ms === null) return '—'
  return String(Math.ceil(ms / 1000))
}

/**
 * Seconds for a board clock. Always two cells, so "9" does not jump left of
 * where "10" was, and "--" rather than a dash the dot-matrix face lacks.
 */
export function formatClock(ms: number | null): string {
  if (ms === null) return '--'
  return String(Math.max(0, Math.ceil(ms / 1000))).padStart(2, '0')
}
