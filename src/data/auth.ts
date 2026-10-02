/**
 * Authentication (PRD §3.3, §8.1).
 *
 * The domain check exists here ONLY for error messaging. The authoritative one
 * is the RLS predicate on every student-facing policy — a client-side check is a
 * courtesy to the user, never a control.
 */

import type { Session, User } from '@supabase/supabase-js'
import { ALLOWED_EMAIL_DOMAIN, supabase } from './client.ts'

export interface Identity {
  userId: string
  email: string
  displayName: string | null
  /** False → the account is off-domain and must be signed out (§8.1). */
  domainOk: boolean
  /**
   * When this sign-in happened. A token refresh keeps it; signing in again
   * changes it, so with userId it names one sign-in.
   */
  signedInAt: string | null
}

export function toIdentity(user: User | null): Identity | null {
  if (!user?.email) return null
  const email = user.email.toLowerCase()
  return {
    userId: user.id,
    email,
    displayName:
      (user.user_metadata?.full_name as string | undefined) ??
      (user.user_metadata?.name as string | undefined) ??
      null,
    domainOk: email.endsWith(`@${ALLOWED_EMAIL_DOMAIN}`),
    signedInAt: user.last_sign_in_at ?? null,
  }
}

export async function signInWithGoogle(redirectPath = '/'): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}${redirectPath}`,
      // `hd` asks Google to show only campus accounts in the picker (§2.1). It
      // is a hint to the picker, not a guarantee — the domain is still checked
      // in the database.
      queryParams: { hd: ALLOWED_EMAIL_DOMAIN, prompt: 'select_account' },
    },
  })
  if (error) throw error
}

/**
 * Signs out this browser only.
 *
 * supabase-js defaults to scope 'global', which ends every session the account
 * has: a professor signing out at their office PC would sign out the lecture
 * hall's laptop mid-class, live control and projector with it. 'local' still
 * revokes this session on the server, so a shared lab machine is properly
 * signed out; it just leaves the account's other devices alone.
 */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' })
}

/**
 * The signed-in session, validated against the server.
 *
 * getSession() alone reads local storage and never asks whether the token is
 * still good. A token whose user no longer exists therefore looks like a healthy
 * session: reads even keep working, because has_capability() matches on email as
 * well as auth.uid() — while every Edge Function call returns 401. The app looks
 * fine and nothing writes. Resetting the local database recreates the auth users
 * and produces exactly this, and the symptom is "the button does nothing".
 *
 * So the token is checked once on load, and a token the server rejects signs the
 * user out — putting them in front of the sign-in that fixes it.
 */
export async function getSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession()
  if (!data.session) return null

  const check = await supabase.auth.getUser()
  if (check.data.user) return data.session

  // Only an AUTHENTICATION failure invalidates the session. A network failure
  // must not: signing a student out because campus Wi-Fi blipped mid-quiz would
  // be far worse than the problem this solves. supabase-js marks transport
  // failures retryable, and gives real rejections a 4xx status.
  const status = check.error?.status ?? 0
  const rejected = status === 401 || status === 403
  if (!rejected) return data.session

  // Clean up this browser's dead session; never reach out to the others.
  await supabase.auth.signOut({ scope: 'local' })
  return null
}

export function onAuthChange(handler: (identity: Identity | null) => void): () => void {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    handler(toIdentity(session?.user ?? null))
  })
  return () => data.subscription.unsubscribe()
}

/**
 * Development-only password sign-in.
 *
 * Google OAuth cannot be exercised against a local `supabase start` stack, and
 * the alternative — building the whole admin surface unable to log in — is
 * worse. Guarded by import.meta.env.DEV, so it is removed from any production
 * build by dead-code elimination rather than by discipline.
 */
export async function devSignIn(email: string, password: string): Promise<void> {
  if (!import.meta.env.DEV) throw new Error('devSignIn is unavailable in production builds')
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
}
