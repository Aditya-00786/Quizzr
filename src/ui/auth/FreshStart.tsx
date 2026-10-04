/**
 * A fresh start at every sign-in.
 *
 * Back walks this tab's history, and signing in does not erase it: without
 * this, Back from a dashboard you have just signed in to steps through the
 * pages of the session before — another course's roster, the join page — which
 * on a shared lab machine may have been someone else's.
 *
 * So every history entry is stamped with the sign-in it was made under. Arriving
 * by Back or Forward on an entry from another sign-in (or from before signing
 * in) keeps going the same way, so Back right after signing in leaves Quizzr,
 * and Forward from outside comes back to the current session. When the browser
 * cannot go further, the entry is replaced by the dashboard. Nothing old is
 * painted on the way: the loading screen holds while it skips.
 *
 * Signing in on the page you are on (a session that lapsed mid-lecture) re-stamps
 * that page rather than leaving it. Signed out, nothing is skipped; RequireAuth
 * already sends a deliberate sign-out's old pages to the entry page.
 *
 * Direction comes from an ordinal of our own, not the router's index: the
 * router's index restarts at every full page load, and signing in can involve
 * one (the dev sign-in reloads; Google's popup signs in on the page).
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { LoadingScreen, entryFor, useAuth } from './AuthProvider.tsx'

interface Stamp {
  /** The sign-in this entry belongs to, or SIGNED_OUT. */
  epoch: string
  /** Order of creation in this tab. A replaced entry keeps the one it replaced. */
  n: number
}

const STAMPS_KEY = 'quizzr:history-stamps'
const LAST_KEY = 'quizzr:history-last'
const COUNTER_KEY = 'quizzr:history-n'
const SIGNED_OUT = 'signed-out'
const KEEP = 300

// sessionStorage, because history is per tab and survives reloads within it.
// Where storage is blocked every read falls back and the guard does nothing.
function read<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable */
  }
}

function keepNewest(stamps: Record<string, Stamp>): Record<string, Stamp> {
  const entries = Object.entries(stamps)
  if (entries.length <= KEEP) return stamps
  return Object.fromEntries(entries.sort((a, b) => b[1].n - a[1].n).slice(0, KEEP))
}

export function FreshStart({ children }: { children: ReactNode }) {
  const { identity, loading } = useAuth()
  const location = useLocation()
  const navigationType = useNavigationType()
  const navigate = useNavigate()
  const [skipping, setSkipping] = useState(false)
  // A page restored from the back-forward cache renders nothing new by itself.
  const [restored, setRestored] = useState(0)
  const minting = useRef(false)
  const skippingFrom = useRef<string | null>(null)
  const epoch = identity ? `${identity.userId}|${identity.signedInAt ?? ''}` : null

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setRestored((n) => n + 1)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  useLayoutEffect(() => {
    if (loading) return
    const { key, pathname, state } = location

    // A fresh page load (the OAuth callback, a reload after replace) has no key
    // of its own: the router calls every such entry "default". Give it one. The
    // address comes from the window, because the auth client has already
    // removed the one-time ?code= that the router still remembers.
    if (key === 'default') {
      minting.current = true
      const here = `${window.location.pathname}${window.location.search}${window.location.hash}`
      navigate(here, { replace: true, state })
      return
    }

    // Already on its way past this entry; a re-run must not re-stamp it.
    if (skippingFrom.current === key) return
    skippingFrom.current = null

    const stamps = read<Record<string, Stamp>>(STAMPS_KEY, {})
    const last = read<string | null>(LAST_KEY, null)
    const mine = epoch ?? SIGNED_OUT
    const stamp = stamps[key]

    if (stamp && last !== key && epoch && stamp.epoch !== epoch) {
      // Arrived by Back or Forward on a page from another sign-in.
      write(LAST_KEY, key)
      const from = last ? stamps[last]?.n : undefined
      const direction = from === undefined ? 0 : Math.sign(stamp.n - from)
      if (direction === 0) {
        navigate(entryFor(pathname), { replace: true })
        return
      }
      skippingFrom.current = key
      setSkipping(true)
      if (direction < 0) window.history.back()
      else window.history.forward()
      // Nothing further that way (the first page in the tab): stop here, on the
      // dashboard rather than the old page.
      window.setTimeout(() => {
        if ((window.history.state as { key?: string } | null)?.key === key) {
          skippingFrom.current = null
          navigate(entryFor(pathname), { replace: true })
        }
      }, 700)
      return
    }

    if (!stamp && epoch && navigationType === 'POP' && !minting.current && last !== null) {
      // Back or Forward onto an entry this tab never stamped: one made before
      // this guard existed, so its sign-in is unknown. Treat it as old.
      navigate(entryFor(pathname), { replace: true })
      return
    }

    let n = stamp?.n
    if (n === undefined) {
      // First sight of this entry. A replacement takes the place, and so the
      // order, of the entry it replaced; anything else is the newest.
      const replaced =
        navigationType === 'REPLACE' && !minting.current && last ? stamps[last]?.n : undefined
      n = replaced ?? read<number>(COUNTER_KEY, 0) + 1
      if (replaced === undefined) write(COUNTER_KEY, n)
    }
    minting.current = false
    stamps[key] = { epoch: mine, n }
    write(STAMPS_KEY, keepNewest(stamps))
    write(LAST_KEY, key)
    setSkipping(false)
  }, [location, navigationType, epoch, loading, navigate, restored])

  if (skipping) return <LoadingScreen />
  return <>{children}</>
}
