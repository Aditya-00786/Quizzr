/**
 * Auth context and the route guard (PRD §3.3).
 *
 * The guard is UX only. `/admin` being unreachable without a session is a
 * convenience; what actually protects course data is has_capability() on every
 * staff operation. If this component were deleted, the database would still say
 * no.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { getSession, identityOf, onAuthChange, signOut, type Identity } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import { sessionTimeLeft } from '@core/sessionPolicy.ts'
import { Button, Notice } from '../components/primitives.tsx'
import { AuthScreen, SignInPanel } from './SignInPanel.tsx'
import { forgetAccount, rememberAccount } from './rememberedAccount.ts'

interface AuthState {
  identity: Identity | null
  loading: boolean
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState>({
  identity: null,
  loading: true,
  signOut: async () => {},
})

/** Where a surface starts: the staff sign-in, or the student join page. */
export function entryFor(pathname: string): '/admin' | '/' {
  return pathname.startsWith('/admin') || pathname.startsWith('/project') ? '/admin' : '/'
}

// Set when this tab signs out on purpose, cleared by the next sign-in. Per tab
// (sessionStorage), because Back is per tab. Storage can be blocked, and then
// the app behaves as it did before: sign-in in place.
const SIGNED_OUT_KEY = 'quizzr:signed-out'

function markSignedOut(on: boolean) {
  try {
    if (on) sessionStorage.setItem(SIGNED_OUT_KEY, '1')
    else sessionStorage.removeItem(SIGNED_OUT_KEY)
  } catch {
    /* storage unavailable */
  }
}

function signedOutOnPurpose(): boolean {
  try {
    return sessionStorage.getItem(SIGNED_OUT_KEY) === '1'
  } catch {
    return false
  }
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [loading, setLoading] = useState(true)
  const queryClient = useQueryClient()
  const lastUserId = useRef<string | null>(null)

  // Whatever was cached belongs to the account that fetched it. When the
  // account changes — signed out, or a different person signed in, possibly
  // in another tab — none of it may be shown to the next one.
  useEffect(() => {
    const userId = identity?.userId ?? null
    if (lastUserId.current !== null && lastUserId.current !== userId) queryClient.clear()
    lastUserId.current = userId
    if (identity) markSignedOut(false)
    // Only a campus account: an outsider's address is never offered back.
    if (identity?.domainOk) rememberAccount(identity.email)
  }, [identity, queryClient])

  useEffect(() => {
    let cancelled = false

    // A page the browser restores from its back-forward cache comes back with
    // its state frozen: a sign-in form after you signed in, or someone's
    // signed-in screen after they signed out. Ask again whenever that happens.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      void getSession().then((session) => {
        if (!cancelled) setIdentity(identityOf(session))
      })
    }
    window.addEventListener('pageshow', onPageShow)

    void getSession().then((session) => {
      if (cancelled) return
      setIdentity(identityOf(session))
      setLoading(false)
    })

    const unsubscribe = onAuthChange((next) => {
      setIdentity(next)
      setLoading(false)
    })

    return () => {
      cancelled = true
      unsubscribe()
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [])

  const doSignOut = useCallback(async () => {
    await signOut()
    setIdentity(null)
  }, [])

  const value = useMemo(
    () => ({ identity, loading, signOut: doSignOut }),
    [identity, loading, doSignOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

/**
 * Signing out on purpose: land on the entry page for the surface you were on —
 * the staff sign-in at /admin, the join page at / — not on the deep link you
 * left. A lapsed session is different, and does not come through here:
 * RequireAuth signs in in place, so a lapse mid-lecture returns to the session
 * or projector it interrupted.
 *
 * The query cache goes too. A lab machine is shared, and the next person to
 * sign in should not see the last one's courses while their own load.
 */
export function useSignOut(): () => Promise<void> {
  const { signOut: doSignOut } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { pathname } = useLocation()
  const entry = entryFor(pathname)

  return useCallback(async () => {
    markSignedOut(true)
    // Before the sign-out lands, so no screen ever reads it as a lapse.
    forgetAccount()
    await doSignOut()
    queryClient.clear()
    navigate(entry, { replace: true })
  }, [doSignOut, queryClient, navigate, entry])
}

export function useAuth(): AuthState {
  return useContext(AuthContext)
}

/**
 * Ends a sign-in at its maximum age (core/sessionPolicy.ts): 12 hours on staff
 * pages, 7 days elsewhere, never during a quiz.
 *
 * Not a deliberate sign-out, so the account stays remembered: the page you are
 * on asks you to sign in again, says why, and offers the same account. Checked
 * on a timer and again whenever the tab comes back, since timers stall while a
 * laptop sleeps.
 */
export function SessionLimit() {
  const { identity, signOut: doSignOut } = useAuth()
  const { pathname } = useLocation()
  const authenticatedAt = identity?.authenticatedAt ?? null

  useEffect(() => {
    if (authenticatedAt === null) return
    let ended = false
    const check = () => {
      const left = sessionTimeLeft(authenticatedAt, pathname, Date.now())
      if (ended || left === null || left > 0) return
      ended = true
      void doSignOut()
    }
    check()
    const left = sessionTimeLeft(authenticatedAt, pathname, Date.now())
    // setTimeout overflows past 2^31 - 1 ms (about 24 days).
    const timer =
      left !== null && left > 0 ? window.setTimeout(check, Math.min(left, 2 ** 31 - 1)) : undefined
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', check)
    }
  }, [authenticatedAt, pathname, doSignOut])

  return null
}

export function LoadingScreen({ label = 'Loading' }: { label?: string }) {
  return (
    // "Please wait" in the world's own grammar: the three shapes filling in
    // turn, and the word beside them. Reduced motion holds them still.
    <div role="status" className="flex min-h-[60vh] flex-col items-center justify-center gap-5">
      <span aria-hidden="true" className="flex items-end gap-2.5">
        <span className="h-5 w-5 rounded-full border-[3px] border-shape-red animate-[shape-fill-red_1.2s_ease-out_infinite]" />
        <span className="h-5 w-5 border-[3px] border-shape-blue animate-[shape-fill-blue_1.2s_ease-out_infinite]" />
        <svg viewBox="0 0 20 20" className="h-5 w-5 animate-[shape-fill-yellow-svg_1.2s_ease-out_infinite]"><path d="M10 1.5L18.5 18.5H1.5z" fill="currentColor" stroke="#f2b91d" strokeWidth={2.5} /></svg>
      </span>
      <span className="text-[15px] font-bold uppercase tracking-[0.16em] text-ink-muted">{label}</span>
    </div>
  )
}

/**
 * An off-domain account is signed out rather than shown an empty dashboard, and
 * gets no request path — that exists for campus accounts which failed a roster
 * check, not for outsiders (§3.5.1).
 */
/**
 * How to name the signed-in person on screen.
 *
 * The Google display name, falling back to the email when Google has none. An
 * email is an identifier, not a way of addressing someone, and on a phone it is
 * a long monospace string the student has to parse to answer "is this me?".
 *
 * Informational only. §3.3 is explicit that a Google display name is
 * user-editable and must never be an authorisation input — nothing here is
 * deciding anything, and the email remains what enrolment is matched on.
 */
export function signedInName(identity: { displayName: string | null; email: string }): string {
  const name = identity.displayName?.trim()
  return name && name.length > 0 ? name : identity.email
}

export function DomainRejected({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  return (
    <AuthScreen>
      <Notice tone="bad" title="This account cannot be used here">
        <p>
          <span className="font-mono">{email}</span> is not a <code>@{ALLOWED_EMAIL_DOMAIN}</code>{' '}
          account.
        </p>
        <p className="mt-2">
          Sign in with your campus account.
        </p>
      </Notice>
      <Button className="mt-4 w-full" onClick={onSignOut}>
        Sign out
      </Button>
    </AuthScreen>
  )
}

/**
 * Signs the visitor in WHERE THEY ARE, rather than sending them to `/`.
 *
 * `/admin` is the staff entry point, so an unauthenticated staff member landing
 * there — from a bookmark, or from the projector window re-authenticating — must
 * be able to sign in on the spot and stay on the page they wanted. Redirecting
 * to the student page and back would lose the destination, which matters most
 * for the deep links: /admin/sessions/<id> during a live quiz, and
 * /project/<id> when the projector needs re-auth mid-lecture (§3.6).
 *
 * `audience` only changes the wording. Authorisation comes from
 * has_capability() on every operation, never from which page someone signed in
 * on.
 */
export function RequireAuth({
  children,
  audience = 'staff',
}: {
  children: ReactNode
  audience?: 'student' | 'staff'
}) {
  const { identity, loading } = useAuth()
  const signOutToEntry = useSignOut()
  const location = useLocation()

  if (loading) return <LoadingScreen />

  if (!identity) {
    // Back after signing out on purpose walks through pages you can no longer
    // see. Send each of them to the entry page rather than showing sign-in on
    // an old deep link — but only after a deliberate sign-out: a session that
    // lapses mid-lecture still signs in in place and returns to the session.
    const entry = entryFor(location.pathname)
    if (signedOutOnPurpose() && location.pathname !== entry) return <Navigate to={entry} replace />

    const here = `${location.pathname}${location.search}`
    return (
      <AuthScreen>
        <SignInPanel audience={audience} redirectTo={here} />
      </AuthScreen>
    )
  }

  if (!identity.domainOk) {
    return <DomainRejected email={identity.email} onSignOut={() => void signOutToEntry()} />
  }
  return <>{children}</>
}
