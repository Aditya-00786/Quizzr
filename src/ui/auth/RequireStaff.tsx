/**
 * The authorisation gate on the staff surface (PRD §3.1).
 *
 * Reported: a student could open /admin/courses/<id>/sections and see part of
 * the dashboard. True. Every panel was gated on a capability, but nothing was
 * gated on having ANY capability, so the shell, the header and the tab bar
 * rendered for anyone signed in, with each panel individually refusing inside
 * it. The data was never exposed — RLS held — but a wall of "you do not have
 * permission" inside a working dashboard is its own kind of wrong: it looks like
 * a product the student is meant to be using and is broken, rather than a page
 * that was never theirs.
 *
 * Note what this can and cannot do. Sign-in itself cannot be restricted to
 * staff, because nobody's role is known until they have signed in — identity
 * comes from the token. So authentication stays shared (one path, one domain
 * check) and authorisation happens the instant identity is known: from that
 * point /admin renders this and nothing else, with no admin chrome around it.
 *
 * Two levels, because they answer different questions:
 *   RequireStaff            — are you staff ANYWHERE? Guards the /admin subtree.
 *   RequireCourseCapability — may you do this HERE? Guards one course or session,
 *                             so a TA on one course cannot browse another's.
 */

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { mayCreateCourses, myCapabilities, myCourses } from '@data/courses.ts'
import { AuthScreen } from './SignInPanel.tsx'
import { LoadingScreen, signedInName, useAuth, useSignOut } from './AuthProvider.tsx'

/**
 * The refusal itself.
 *
 * Deliberately rendered in the pre-auth shell rather than inside AdminShell:
 * showing admin navigation around "you are not authorised" is exactly the
 * half-dashboard this is meant to remove.
 */
export function NotAuthorised({ detail }: { detail?: string }) {
  const { identity } = useAuth()
  const signOut = useSignOut()

  return (
    <AuthScreen>
      <div>
        <h2 className="text-[22px] font-bold leading-tight">You are not authorised to view this page</h2>
        <p className="mt-1.5 text-[15px] text-ink-muted">
          {detail ?? 'This area is for teaching staff.'}
        </p>

        <div className="mt-6 space-y-3 border-t-[3px] border-ink pt-4 text-[15px]">
          <p className="text-ink-muted">
            <strong className="font-bold text-ink">If you are a student</strong>, go to{' '}
            <Link to="/" className="font-semibold text-action underline">
              the join page
            </Link>{' '}
            and enter the code on the screen.
          </p>
          <p className="text-ink-muted">
            <strong className="font-bold text-ink">If you should have staff access</strong>, ask
            the course owner to add you.
          </p>
        </div>
      </div>

      {identity && (
        <div className="mt-8 flex items-center justify-between gap-3 text-[14px] text-ink-muted">
          <span className="truncate">{signedInName(identity)}</span>
          <button
            type="button"
            onClick={() => void signOut()}
            className="shrink-0 text-ink underline decoration-2 underline-offset-4 hover:text-ink-muted"
          >
            Sign out
          </button>
        </div>
      )}
    </AuthScreen>
  )
}

/**
 * Staff anywhere: a membership on at least one course, or permission to create
 * one (a new instructor with no courses yet is still staff).
 *
 * Both queries are the ones AdminHome already runs, under the same keys, so the
 * gate costs no extra round trip once inside.
 */
export function RequireStaff({ children }: { children: ReactNode }) {
  const courses = useQuery({ queryKey: ['my-courses'], queryFn: myCourses })
  const mayCreate = useQuery({ queryKey: ['may-create-courses'], queryFn: mayCreateCourses })

  if (courses.isLoading || mayCreate.isLoading) return <LoadingScreen />

  // A failed query is not permission. Treat it as refusal rather than assuming
  // access, and let the error surface through the refusal copy.
  const isStaff = (courses.data?.length ?? 0) > 0 || mayCreate.data === true
  if (!isStaff) return <NotAuthorised />

  return <>{children}</>
}

/**
 * Capability on one specific course.
 *
 * `courseId` may be null while the caller is still resolving it from a session
 * or bank id; that renders as loading, never as permission.
 */
export function RequireCourseCapability({
  courseId,
  capability,
  children,
}: {
  courseId: string | null
  /** Omit to require only that the account is a member of this course. */
  capability?: string
  children: ReactNode
}) {
  const capabilities = useQuery({
    queryKey: ['capabilities', courseId],
    enabled: courseId !== null,
    queryFn: () => myCapabilities(courseId!),
  })

  if (courseId === null || capabilities.isLoading) return <LoadingScreen />

  const held = capabilities.data ?? []
  const allowed = capability ? held.includes(capability) : held.length > 0
  if (!allowed) {
    return (
      <NotAuthorised
        detail={
          held.length === 0
            ? 'You are not on the teaching staff for this course.'
            : 'Your role on this course does not include this page.'
        }
      />
    )
  }

  return <>{children}</>
}
