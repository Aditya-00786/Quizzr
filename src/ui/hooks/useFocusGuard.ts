/**
 * The phone's half of the focus rules: notices when the student leaves the
 * quiz and comes back, tells the server, and keeps the screen in full screen
 * and awake.
 *
 * Leaving is any of: the page hidden (another app or tab, the phone locked),
 * the window losing focus (another window), or full screen exited wherever
 * full screen is possible. The server applies the rules on its own clock
 * (report_focus); the phone's part is to report promptly and to explain.
 *
 * Reports, all to report_focus:
 *   'left'     the moment an absence starts — sent from the event handler
 *              itself, since a phone may stop running the page's code moments
 *              after it is hidden.
 *   'present'  on return, carrying the phone's own measure of the absence for
 *              when the 'left' never got out. Resent with the SAME sequence
 *              number until it lands, so a reply lost on the network cannot
 *              count one absence twice.
 *   heartbeat  the current one again every few seconds: quickly while away
 *              (to learn of a suspension) or suspended (to learn of a
 *              reinstatement), slowly while present.
 *
 * The rules run only once the student has said they are ready (the note
 * before the quiz) and again after a reinstatement: being sent to full screen
 * takes a tap, and nobody is timed on a screen they have not yet read.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  focusRulesApply,
  isAway,
  leaveNotice,
  nextFocusSeq,
  type PageFocus,
} from '@core/focusRules.ts'
import { readFocusStatus, reportFocus, type FocusStatus } from '@data/student.ts'

export interface FocusGuard {
  /** This quiz's rules and where the student stands; null until first heard. */
  status: FocusStatus | null
  /** The server has answered at least once (status may still be null: no rules to apply). */
  checked: boolean
  fullscreenSupported: boolean
  /** In full screen, or on a device where full screen is impossible. */
  inFullscreen: boolean
  /** The student has read the note and said they are ready, on this phone. */
  ready: boolean
  /** Reinstated after a suspension, and not yet back in. */
  reinstated: boolean
  /** The quiz has since been opened in another tab, which is now the one that counts. */
  displaced: boolean
  /** The rules are running for this student now. */
  tracking: boolean
  /**
   * While the rules run and the student is away: when the absence starts to
   * count (this phone's clock). In the future during the grace period at Start.
   */
  awaySince: number | null
  /** Said after an absence that counted against the student. */
  notice: string | null
  dismissNotice: () => void
  /** The student's tap: full screen, the screen kept awake, and into the quiz. */
  enter: () => Promise<void>
  /** Make this tab the quiz again, after it was opened in another. */
  takeOverTab: () => void
}

/** How often to repeat the current report, by situation. */
const HEARTBEAT_MS = { away: 2000, returning: 2000, suspended: 4000, present: 15000 } as const

type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }

function canFullscreen(): boolean {
  const doc = document as FullscreenDocument
  return Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled)
}

function isFullscreen(): boolean {
  const doc = document as FullscreenDocument
  return (doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null) !== null
}

/**
 * Asks for full screen. Some embedded browsers neither grant nor refuse, and
 * leave the request hanging; the wait is capped so the tap is never stuck —
 * full screen arriving late is still noticed (fullscreenchange).
 */
async function goFullscreen(): Promise<void> {
  const root = document.documentElement as FullscreenElement
  const request = root.requestFullscreen
    ? root.requestFullscreen({ navigationUI: 'hide' })
    : root.webkitRequestFullscreen?.()
  await Promise.race([
    Promise.resolve(request),
    new Promise((resolve) => window.setTimeout(resolve, 1500)),
  ])
}

function leaveFullscreen(): void {
  if (!isFullscreen()) return
  const doc = document as FullscreenDocument
  const exit = doc.exitFullscreen?.bind(doc) ?? doc.webkitExitFullscreen?.bind(doc)
  void Promise.resolve(exit?.()).catch(() => undefined)
}

function readPage(): PageFocus {
  return {
    hidden: document.visibilityState === 'hidden',
    focused: document.hasFocus(),
    fullscreenSupported: canFullscreen(),
    fullscreen: isFullscreen(),
  }
}

/**
 * The quiz this phone has said it is ready for. One key, holding the session
 * id, so flags from quizzes the student was not on the page to see end do not
 * pile up.
 */
const READY_KEY = 'quizzr:ready'

/**
 * Which tab is the quiz, when it is open in more than one: the one opened, or
 * returned to, last. Only that tab reports — a forgotten tab in the background
 * would otherwise report the student as gone while they sit in the other.
 */
const OWNER_KEY = 'quizzr:quiz-tab'

function claimTab(sessionId: string, tabId: string): void {
  try {
    localStorage.setItem(OWNER_KEY, JSON.stringify({ sessionId, tabId }))
  } catch {
    // Storage unavailable: each tab acts alone, as before.
  }
}

function storedReady(sessionId: string): boolean {
  try {
    return localStorage.getItem(READY_KEY) === sessionId
  } catch {
    return false
  }
}

export function useFocusGuard(sessionId: string, state: string | null): FocusGuard {
  const [status, setStatus] = useState<FocusStatus | null>(null)
  const [checked, setChecked] = useState(false)
  const [page, setPage] = useState<PageFocus>(readPage)
  const [ready, setReady] = useState(() => storedReady(sessionId))
  const [reinstated, setReinstated] = useState(false)
  const [awaySince, setAwaySince] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [displaced, setDisplaced] = useState(false)
  const [tabId] = useState(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`)

  const over = state === 'ENDED' || state === 'ABANDONED'
  // The server must also say the rules apply: its answer carries the grace
  // period at Start, which has to be known before an absence is timed.
  const tracking =
    status !== null &&
    status.enforced &&
    status.active &&
    !status.suspended &&
    focusRulesApply(state) &&
    ready &&
    !reinstated &&
    !displaced

  // This tab is the quiz from the moment it opens; another tab opening it
  // later takes over.
  useEffect(() => {
    claimTab(sessionId, tabId)
    const onStorage = (event: StorageEvent) => {
      if (event.key !== OWNER_KEY || event.newValue === null) return
      try {
        const owner = JSON.parse(event.newValue) as { sessionId?: string; tabId?: string }
        if (owner.sessionId === sessionId && owner.tabId !== tabId) setDisplaced(true)
      } catch {
        // Not ours to read.
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [sessionId, tabId])

  // Everything the event handlers read lives in refs: they must act inside the
  // event, before the page is frozen, not on a later render.
  const trackingRef = useRef(tracking)
  /** When the current absence starts to count: its start, or the grace's end if later. */
  const awayStart = useRef<number | null>(null)
  /** The end of the grace period at Start, by this phone's clock. */
  const graceUntil = useRef(0)
  const pendingReturn = useRef<{ seq: number; awayMs: number } | null>(null)
  const lastSeq = useRef(0)
  const lastSentAt = useRef(0)
  const requests = useRef(0)
  const applied = useRef(0)
  const wasSuspended = useRef(false)

  const applyStatus = useCallback((request: number, next: FocusStatus | null) => {
    setChecked(true)
    // Replies can arrive out of order; only the newest request's answer counts.
    if (request < applied.current || next === null) return
    applied.current = request
    if (wasSuspended.current && !next.suspended) setReinstated(true)
    wasSuspended.current = next.suspended
    if (next.active && next.graceLeftMs > 0) graceUntil.current = Date.now() + next.graceLeftMs
    setStatus(next)
    // Line the countdown up with the server's clock, which may have started at
    // a 'left' sent before a reload.
    if (next.awayForMs !== null && awayStart.current !== null) {
      const serverStart = Date.now() - next.awayForMs
      if (serverStart < awayStart.current) {
        awayStart.current = serverStart
        setAwaySince(serverStart)
      }
    }
  }, [])

  const send = useCallback(
    (event: 'left' | 'present', seq: number, awayMs = 0) => {
      const request = ++requests.current
      lastSentAt.current = Date.now()
      return reportFocus({ sessionId, event, seq, awayMs }).then(
        (next) => {
          applyStatus(request, next)
          return next
        },
        // Lost on the network: the heartbeat sends it again.
        () => undefined,
      )
    },
    [sessionId, applyStatus],
  )

  const flushReturn = useCallback(() => {
    const pending = pendingReturn.current
    if (!pending) return
    void send('present', pending.seq, pending.awayMs).then((next) => {
      if (next === undefined) return
      if (pendingReturn.current === pending) pendingReturn.current = null
      if (next?.counted && !next.suspended) setNotice(leaveNotice(next.leaveCount, next.maxLeaves))
    })
  }, [send])

  /** Start or end an absence to match the page as it is now. */
  const reconcile = useCallback(() => {
    const now = readPage()
    setPage(now)
    if (!trackingRef.current) {
      awayStart.current = null
      setAwaySince(null)
      return
    }
    if (isAway(now)) {
      if (awayStart.current !== null) return
      // Inside the grace period at Start an absence counts only from its end.
      awayStart.current = Math.max(Date.now(), graceUntil.current)
      setAwaySince(awayStart.current)
      // A return still unconfirmed is overtaken by this report.
      pendingReturn.current = null
      lastSeq.current = nextFocusSeq(lastSeq.current, Date.now())
      void send('left', lastSeq.current)
    } else if (awayStart.current !== null) {
      const awayMs = Math.max(0, Date.now() - awayStart.current)
      awayStart.current = null
      setAwaySince(null)
      lastSeq.current = nextFocusSeq(lastSeq.current, Date.now())
      pendingReturn.current = { seq: lastSeq.current, awayMs }
      flushReturn()
    }
  }, [send, flushReturn])

  // The page's own signals.
  useEffect(() => {
    const onChange = () => reconcile()
    document.addEventListener('visibilitychange', onChange)
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('webkitfullscreenchange', onChange)
    window.addEventListener('focus', onChange)
    window.addEventListener('blur', onChange)
    window.addEventListener('pagehide', onChange)
    window.addEventListener('pageshow', onChange)
    return () => {
      document.removeEventListener('visibilitychange', onChange)
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('webkitfullscreenchange', onChange)
      window.removeEventListener('focus', onChange)
      window.removeEventListener('blur', onChange)
      window.removeEventListener('pagehide', onChange)
      window.removeEventListener('pageshow', onChange)
    }
  }, [reconcile])

  // The rules starting or stopping for this student: the quiz starting, the
  // student saying they are ready, a suspension, the end.
  useEffect(() => {
    trackingRef.current = tracking
    if (tracking && !isAway(readPage())) {
      // In, and here: one report so the server's view is current.
      lastSeq.current = nextFocusSeq(lastSeq.current, Date.now())
      void send('present', lastSeq.current)
    }
    reconcile()
  }, [tracking, reconcile, send])

  // Where the student stands: on arrival, and as the quiz moves on.
  useEffect(() => {
    const request = ++requests.current
    void readFocusStatus(sessionId).then(
      (next) => applyStatus(request, next),
      () => undefined,
    )
  }, [sessionId, state, applyStatus])

  // The heartbeat.
  useEffect(() => {
    if (over) return
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - lastSentAt.current
      if (status === null) {
        if (elapsed >= HEARTBEAT_MS.suspended) {
          lastSentAt.current = Date.now()
          const request = ++requests.current
          void readFocusStatus(sessionId).then((next) => applyStatus(request, next), () => undefined)
        }
        return
      }
      if (!status.enforced || !focusRulesApply(state)) return
      if (status.suspended) {
        if (elapsed >= HEARTBEAT_MS.suspended) {
          lastSentAt.current = Date.now()
          const request = ++requests.current
          void readFocusStatus(sessionId).then((next) => applyStatus(request, next), () => undefined)
        }
        return
      }
      if (!trackingRef.current) return
      if (pendingReturn.current) {
        if (elapsed >= HEARTBEAT_MS.returning) flushReturn()
      } else if (awayStart.current !== null) {
        if (elapsed >= HEARTBEAT_MS.away) {
          lastSeq.current = nextFocusSeq(lastSeq.current, Date.now())
          void send('left', lastSeq.current)
        }
      } else if (elapsed >= HEARTBEAT_MS.present) {
        lastSeq.current = nextFocusSeq(lastSeq.current, Date.now())
        void send('present', lastSeq.current)
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [over, status, state, sessionId, applyStatus, flushReturn, send])

  // Keeping the screen on. The lock lapses whenever the page is hidden, so it
  // is taken again on every return.
  const wakeLock = useRef<WakeLockSentinel | null>(null)
  const wantAwake = useRef(false)
  const keepAwake = useCallback(async () => {
    wantAwake.current = true
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return
    if (wakeLock.current && !wakeLock.current.released) return
    try {
      wakeLock.current = await navigator.wakeLock.request('screen')
    } catch {
      // Low battery mode, or not allowed: the phone may sleep, and the
      // selection still goes in at the close (auto-submit).
    }
  }, [])
  useEffect(() => {
    const onVisible = () => {
      if (wantAwake.current && document.visibilityState === 'visible') void keepAwake()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      void wakeLock.current?.release().catch(() => undefined)
    }
  }, [keepAwake])

  // The end: out of full screen, the screen free to sleep, and nothing left on
  // this phone about the quiz.
  useEffect(() => {
    if (!over) return
    wantAwake.current = false
    void wakeLock.current?.release().catch(() => undefined)
    leaveFullscreen()
    try {
      if (localStorage.getItem(READY_KEY) === sessionId) localStorage.removeItem(READY_KEY)
    } catch {
      // Storage unavailable: nothing was kept.
    }
  }, [over, sessionId])

  const enter = useCallback(async () => {
    if (canFullscreen() && !isFullscreen()) {
      try {
        await goFullscreen()
      } catch {
        // Refused (no gesture, or the browser said no): the overlay asks again.
      }
    }
    void keepAwake()
    try {
      localStorage.setItem(READY_KEY, sessionId)
    } catch {
      // Private mode: ready for this page only.
    }
    claimTab(sessionId, tabId)
    setDisplaced(false)
    setReady(true)
    setReinstated(false)
    setPage(readPage())
  }, [keepAwake, sessionId, tabId])

  const takeOverTab = useCallback(() => {
    claimTab(sessionId, tabId)
    setDisplaced(false)
    setPage(readPage())
  }, [sessionId, tabId])

  const dismissNotice = useCallback(() => setNotice(null), [])

  // A notice is for the moment the student is back; it does not linger.
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 9000)
    return () => window.clearTimeout(timer)
  }, [notice])

  return {
    status,
    checked,
    fullscreenSupported: page.fullscreenSupported,
    inFullscreen: !page.fullscreenSupported || page.fullscreen,
    ready,
    reinstated,
    displaced,
    tracking,
    awaySince: tracking ? awaySince : null,
    notice,
    dismissNotice,
    enter,
    takeOverTab,
  }
}
