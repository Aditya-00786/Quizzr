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
  useState,
  type ReactNode,
} from 'react'
import { useLocation } from 'react-router-dom'
import { getSession, onAuthChange, signOut, toIdentity, type Identity } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import { Button, Notice } from '../components/primitives.tsx'
import { AuthScreen, SignInPanel } from './SignInPanel.tsx'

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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false

    void getSession().then((session) => {
      if (cancelled) return
      setIdentity(toIdentity(session?.user ?? null))
      setLoading(false)
    })

    const unsubscribe = onAuthChange((next) => {
      setIdentity(next)
      setLoading(false)
    })

    return () => {
      cancelled = true
      unsubscribe()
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

export function useAuth(): AuthState {
  return useContext(AuthContext)
}

export function LoadingScreen({ label = 'Loading' }: { label?: string }) {
  return (
    // The board's own "please wait": the word, lit and pulsing, where the
    // content will be. No spinner — nothing on a station board spins.
    <div role="status" className="flex min-h-[60vh] items-center justify-center">
      <span className="font-cond text-xl font-semibold uppercase tracking-[0.1em] text-ink-muted">
        {label}
      </span>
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
          Sign in with your campus account. Error code <span className="font-mono">ERR_DOMAIN</span>.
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
  const { identity, loading, signOut: doSignOut } = useAuth()
  const location = useLocation()

  if (loading) return <LoadingScreen />

  if (!identity) {
    const here = `${location.pathname}${location.search}`
    return (
      <AuthScreen>
        <div className="card p-5">
          <SignInPanel audience={audience} redirectTo={here} />
        </div>
      </AuthScreen>
    )
  }

  if (!identity.domainOk) {
    return <DomainRejected email={identity.email} onSignOut={() => void doSignOut()} />
  }
  return <>{children}</>
}
