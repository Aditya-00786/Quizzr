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

export async function signOut(): Promise<void> {
  await supabase.auth.signOut()
}

export async function getSession(): Promise<Session | null> {
  const { data } = await supabase.auth.getSession()
  return data.session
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
