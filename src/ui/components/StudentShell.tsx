/**
 * The frame of the student's own pages — their courses, and one course — as
 * opposed to the join and quiz screens: the wordmark home to the join page, who
 * is signed in, Sign out, and the rejoin prompt for a quiz still running.
 */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Wordmark } from './board.tsx'
import { ResumePrompt } from './ResumePrompt.tsx'
import { signedInName, useAuth, useSignOut } from '../auth/AuthProvider.tsx'

export function StudentShell({ children }: { children: ReactNode }) {
  const { identity } = useAuth()
  const signOut = useSignOut()

  return (
    <div className="min-h-[100dvh]">
      <ResumePrompt />
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-6 lg:px-16 lg:py-8">
        <Link to="/" aria-label="Quizzr — join a quiz">
          <Wordmark className="text-[20px] lg:text-[28px]" />
        </Link>
        <div className="flex items-center gap-5 text-[14px]">
          {identity && (
            <span className="hidden max-w-[16rem] truncate text-ink-muted sm:inline">
              {signedInName(identity)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="font-bold uppercase tracking-[0.14em] underline decoration-2 underline-offset-4 hover:text-ink-muted"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 pb-16 lg:px-16">{children}</main>
    </div>
  )
}
