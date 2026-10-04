/**
 * How long one sign-in lasts.
 *
 * A Supabase session renews itself indefinitely, which on a personal phone is
 * what you want and on the lecture-hall laptop or a lab PC is not: whoever sits
 * down next inherits the last person's courses. So a sign-in has a maximum age,
 * counted from when the person actually authenticated (a token refresh does not
 * reset it):
 *
 *   staff surfaces  12 hours  — shared machines, and the power to change grades
 *   everything else  7 days   — a student's own phone, signed in for the week
 *
 * And it is never cut short in the middle of a quiz. The live surfaces — a
 * student's quiz, the live control, the projector — are exempt; a sign-in that
 * passes its limit there ends when the person next lands anywhere else.
 *
 * This is a courtesy on the client, like the route guards: it ends this
 * browser's session. Revoking a stolen refresh token is the server's job.
 */

const HOUR = 60 * 60 * 1000

export const STAFF_MAX_SESSION_MS = 12 * HOUR
export const STUDENT_MAX_SESSION_MS = 7 * 24 * HOUR

/** A quiz is running on this page: the student's quiz, live control, the projector. */
export function isLiveSurface(pathname: string): boolean {
  return (
    pathname.startsWith('/join/') ||
    pathname.startsWith('/project/') ||
    /^\/admin\/sessions\/[^/]+\/?$/.test(pathname)
  )
}

export function maxSessionAgeMs(pathname: string): number {
  const staff = pathname.startsWith('/admin') || pathname.startsWith('/project')
  return staff ? STAFF_MAX_SESSION_MS : STUDENT_MAX_SESSION_MS
}

/**
 * Milliseconds this sign-in has left on this page: null where it is never cut
 * short, zero or less once it is over.
 */
export function sessionTimeLeft(authenticatedAt: number, pathname: string, now: number): number | null {
  if (isLiveSurface(pathname)) return null
  return authenticatedAt + maxSessionAgeMs(pathname) - now
}
