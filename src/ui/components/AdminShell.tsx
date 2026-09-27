/**
 * Chrome shared by every admin screen. One top bar, no sidebar — a course has
 * seven panels, which is a tab strip, not a navigation tree.
 */

import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Badge, Button } from './primitives.tsx'
import { Wordmark } from './board.tsx'
import { signedInName, useAuth } from '../auth/AuthProvider.tsx'
import { ToastProvider } from './Toast.tsx'

export function AdminShell({ children }: { children: ReactNode }) {
  const { identity, signOut } = useAuth()

  return (
    <ToastProvider>
      <div className="min-h-screen bg-surface-sunken">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link to="/admin" aria-label="Quizzr — all courses" className="rounded-[3px]">
            <Wordmark className="text-[26px]" />
          </Link>
          <div className="flex items-center gap-3">
            <span className="hidden max-w-[16rem] truncate text-[14px] text-ink-muted sm:inline">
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
  const activeRef = useRef<HTMLAnchorElement | null>(null)

  // Seven tabs do not fit a phone. The strip scrolls, and the tab you are on is
  // brought into view — otherwise opening Quizzes on a phone shows a strip with
  // no highlighted tab at all, which reads as "you are nowhere".
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [pathname])

  return (
    <nav className="mb-7 flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => {
        const active = pathname === tab.to || pathname.startsWith(`${tab.to}/`)
        return (
          <Link
            key={tab.to}
            to={tab.to}
            ref={active ? activeRef : undefined}
            aria-current={active ? 'page' : undefined}
            className={[
              '-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 font-cond text-[14px] font-semibold uppercase tracking-[0.08em] transition-colors',
              active
                ? 'border-accent text-accent'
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
      <p className="font-cond text-lg font-semibold">Not available for your role</p>
      <p className="mx-auto mt-1 max-w-md text-[15px] text-ink-muted">
        This needs the <span className="font-mono text-xs">{capability}</span> capability. Ask a
        course owner if you need it.
      </p>
    </div>
  )
}
