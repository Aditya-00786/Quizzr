/**
 * "You're still in a quiz" — offered when a student who joined a session that
 * is still running comes back to Quizzr: after a dropped connection, a closed
 * tab, or signing in again.
 *
 * The quiz is named the way a student would recognise it: the quiz's own
 * title, then the course and their section. Rejoining is joining again with
 * the code (the server lets an existing participant back in even after entry
 * is locked), so it lands on the live session, wherever it has got to.
 *
 * "Not now" holds for this tab, per session: a student who chose to leave is
 * not asked again on every page, but a new tab or a new sign-in asks once more.
 */

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { myResumableSession } from '@data/student.ts'
import { useAuth } from '../auth/AuthProvider.tsx'
import { Button } from './primitives.tsx'
import { Lamp } from './board.tsx'

const DISMISSED_KEY = 'quizzr:resume-dismissed'

function readDismissed(): string | null {
  try {
    return sessionStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

function writeDismissed(sessionId: string) {
  try {
    sessionStorage.setItem(DISMISSED_KEY, sessionId)
  } catch {
    /* storage unavailable: the prompt simply comes back next visit */
  }
}

export function ResumePrompt() {
  const navigate = useNavigate()
  const { identity } = useAuth()
  const [dismissed, setDismissed] = useState(readDismissed)

  const resumable = useQuery({
    queryKey: ['resumable-session', identity?.userId],
    queryFn: myResumableSession,
    enabled: Boolean(identity?.domainOk),
    // Always ask afresh: whether the quiz is still running is the whole point.
    staleTime: 0,
  })

  const session = resumable.data
  const open = Boolean(session) && dismissed !== session?.sessionId

  const notNow = () => {
    if (!session) return
    writeDismissed(session.sessionId)
    setDismissed(session.sessionId)
  }

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') notNow()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // Re-bound whenever the prompt opens, so notNow sees the session that opened it.
  }, [open])

  if (!open || !session) return null

  const notStarted = session.state === 'LOBBY'

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="resume-title"
        aria-describedby="resume-detail"
        className="w-full max-w-md border-[6px] border-ink bg-surface-field p-6 lg:max-w-lg lg:p-10"
      >
        <p className="flex items-center gap-2.5 text-[12px] font-bold uppercase tracking-[0.16em]">
          <Lamp on />
          {notStarted ? 'Waiting to start' : 'In progress'}
        </p>
        <h2 id="resume-title" className="display mt-3 text-[40px] lg:text-[52px]">
          You're still in a quiz
        </h2>

        <div className="mt-6 border-t-[3px] border-ink pt-4">
          <p className="text-[20px] font-bold leading-snug lg:text-[22px]">{session.quizTitle}</p>
          <p className="mt-1 text-[15px] text-ink-muted">
            {session.courseCode} · {session.courseName}
          </p>
          <p className="text-[15px] text-ink-muted">{session.sectionName}</p>
        </div>

        <p id="resume-detail" className="mt-5 text-[16px] leading-relaxed">
          {notStarted
            ? 'It has not started yet. Rejoin so you are in the room when it does.'
            : 'Rejoin to carry on from the current question. The answers you have already submitted are saved.'}
        </p>

        <div className="mt-8 flex flex-col gap-3">
          <Button
            // The one action the prompt exists for; Escape is Not now.
            autoFocus
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => navigate(`/join/${session.joinCode}`)}
          >
            Rejoin quiz
          </Button>
          <Button variant="ghost" className="self-center" onClick={notNow}>
            Not now
          </Button>
        </div>
      </div>
    </div>
  )
}
