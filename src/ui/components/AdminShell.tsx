/**
 * Chrome shared by every admin screen. One top bar and the black spine down the
 * left edge; no sidebar — a course has seven panels, which is a tab strip, not a
 * navigation tree.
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
      <div className="relative min-h-screen bg-paper pl-3 sm:pl-[34px]">
        {/* The page's spine: a black bar down the left edge capped by a red
            square, the one fixed piece of the composition on every admin
            screen. */}
        <span aria-hidden="true" className="fixed inset-y-0 left-0 w-3 bg-ink sm:w-[34px]" />
        <span aria-hidden="true" className="fixed left-3 top-0 h-3 w-3 bg-shape-red sm:left-[34px] sm:h-[34px] sm:w-[34px]" />
        <header>
          <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between px-6 sm:px-10">
            <Link to="/admin" aria-label="Quizzr — all courses">
              <Wordmark className="text-[28px]" />
            </Link>
            <div className="flex items-center gap-4">
              <span className="hidden max-w-[16rem] truncate text-[15px] text-ink-muted sm:inline">
                {identity ? signedInName(identity) : null}
              </span>
              <Button size="sm" variant="ghost" onClick={() => void signOut()}>
                Sign out
              </Button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-6 pb-16 pt-6 sm:px-10">{children}</main>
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
    <nav className="mb-8 flex gap-8 overflow-x-auto border-b-[3px] border-ink [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => {
        const active = pathname === tab.to || pathname.startsWith(`${tab.to}/`)
        return (
          <Link
            key={tab.to}
            to={tab.to}
            ref={active ? activeRef : undefined}
            aria-current={active ? 'page' : undefined}
            className={[
              // The active tab is marked the way the boards mark it: a red bar
              // laid across its top edge.
              'flex shrink-0 items-center gap-2 border-t-[6px] pb-3 pt-2.5 text-[15px] font-bold uppercase tracking-[0.12em] transition-colors duration-150',
              active
                ? 'border-shape-red text-ink'
                : 'border-transparent text-ink-muted hover:text-ink',
            ].join(' ')}
          >
            {tab.label}
            {tab.badge !== undefined && tab.badge > 0 && (
              <Badge tone="warn" className="tabular">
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
      <p className="text-lg font-extrabold uppercase tracking-[0.02em]">Not available for your role</p>
      <p className="mx-auto mt-1 max-w-md text-[15px] text-ink-muted">
        This needs the <span className="font-mono text-xs">{capability}</span> capability. Ask a
        course owner if you need it.
      </p>
    </div>
  )
}
