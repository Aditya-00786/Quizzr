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
import { getSession, onAuthChange, signOut, toIdentity, type Identity } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import { Button, Notice, Spinner } from '../components/primitives.tsx'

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
    <div className="flex min-h-[60vh] items-center justify-center gap-2 text-sm text-ink-muted">
      <Spinner />
      {label}
    </div>
  )
}

/**
 * An off-domain account is signed out rather than shown an empty dashboard, and
 * gets no request path — that exists for campus accounts which failed a roster
 * check, not for outsiders (§3.5.1).
 */
export function DomainRejected({ email, onSignOut }: { email: string; onSignOut: () => void }) {
  return (
    <div className="mx-auto max-w-md px-6 py-20">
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
    </div>
  )
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { identity, loading, signOut: doSignOut } = useAuth()

  if (loading) return <LoadingScreen />
  if (!identity) return <SignInPrompt />
  if (!identity.domainOk) {
    return <DomainRejected email={identity.email} onSignOut={() => void doSignOut()} />
  }
  return <>{children}</>
}

function SignInPrompt() {
  return (
    <div className="mx-auto max-w-md px-6 py-20 text-center">
      <h1 className="text-lg font-semibold">Sign in required</h1>
      <p className="mt-1 text-sm text-ink-muted">
        Staff access needs a campus Google account.
      </p>
      <Button variant="primary" className="mt-6 w-full" onClick={() => (window.location.href = '/')}>
        Go to sign in
      </Button>
    </div>
  )
}
