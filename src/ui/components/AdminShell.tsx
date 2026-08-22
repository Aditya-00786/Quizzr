/**
 * Chrome shared by every admin screen. One top bar, no sidebar — a course has
 * seven panels, which is a tab strip, not a navigation tree.
 */

import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Badge, Button } from './primitives.tsx'
import { signedInName, useAuth } from '../auth/AuthProvider.tsx'
import { ToastProvider } from './Toast.tsx'

export function AdminShell({ children }: { children: ReactNode }) {
  const { identity, signOut } = useAuth()

  return (
    <ToastProvider>
      <div className="min-h-screen bg-surface-sunken">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link to="/admin" className="text-sm font-semibold tracking-tight">
            Quizzr
          </Link>
          <div className="flex items-center gap-3">
            <span className="hidden max-w-[16rem] truncate text-xs text-ink-faint sm:inline">
              {identity ? signedInName(identity) : null}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </div>
    </ToastProvider>
  )
}

export interface TabDef {
  to: string
  label: string
  /** Rendered as a count badge; omitted when zero. */
  badge?: number
}

export function Tabs({ tabs }: { tabs: TabDef[] }) {
  const { pathname } = useLocation()

  return (
    <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => {
        const active = pathname === tab.to || pathname.startsWith(`${tab.to}/`)
        return (
          <Link
            key={tab.to}
            to={tab.to}
            aria-current={active ? 'page' : undefined}
            className={[
              'flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors',
              active
                ? 'border-accent font-medium text-ink'
                : 'border-transparent text-ink-muted hover:text-ink',
            ].join(' ')}
          >
            {tab.label}
            {tab.badge !== undefined && tab.badge > 0 && (
              <Badge tone="accent" className="tabular">
                {tab.badge}
              </Badge>
            )}
          </Link>
        )
      })}
    </nav>
  )
}

/**
 * Shown in place of a panel a role cannot use. Naming the capability is
 * deliberate: "you need manage_roster" is actionable, "forbidden" is not.
 */
export function NoCapability({ capability }: { capability: string }) {
  return (
    <div className="card px-5 py-12 text-center">
      <p className="text-sm font-medium">Not available for your role</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
        This needs the <span className="font-mono text-xs">{capability}</span> capability. Ask a
        course owner if you need it.
      </p>
    </div>
  )
}
