/**
 * Authentication (PRD §3.3, §8.1).
 *
 * The domain check exists here ONLY for error messaging. The authoritative one
 * is the RLS predicate on every student-facing policy — a client-side check is a
 * courtesy to the user, never a control.
 */

import type { Session, User } from '@supabase/supabase-js'
import { ALLOWED_EMAIL_DOMAIN, UserError, supabase } from './client.ts'
import { requestGoogleIdToken, type GoogleIdToken } from './googleSignIn.ts'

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
  /**
   * When this browser's session authenticated, in ms — the clock a sign-in's
   * maximum age runs on. Read from the session's own token, so a sign-in on
   * another device (which moves signedInAt) does not extend it.
   */
  authenticatedAt: number | null
}

export function toIdentity(user: User | null, accessToken?: string): Identity | null {
  if (!user?.email) return null
  const email = user.email.toLowerCase()
  const lastSignIn = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN
  return {
    userId: user.id,
    email,
    displayName:
      (user.user_metadata?.full_name as string | undefined) ??
      (user.user_metadata?.name as string | undefined) ??
      null,
    domainOk: email.endsWith(`@${ALLOWED_EMAIL_DOMAIN}`),
    signedInAt: user.last_sign_in_at ?? null,
    authenticatedAt:
      (accessToken ? authenticatedAtOf(accessToken) : null) ??
      (Number.isFinite(lastSignIn) ? lastSignIn : null),
  }
}

export function identityOf(session: Session | null): Identity | null {
  return toIdentity(session?.user ?? null, session?.access_token)
}

/**
 * When a session authenticated, from its access token's `amr` claim.
 *
 * Supabase stamps each authentication method with a timestamp and carries the
 * stamps over unchanged on every refresh, so this is the time the person signed
 * in, however many times the token has been renewed since. Null when the token
 * does not say.
 */
export function authenticatedAtOf(accessToken: string): number | null {
  const amr = jwtClaims(accessToken)?.amr
  if (!Array.isArray(amr)) return null
  const stamps = amr
    .map((entry: { timestamp?: unknown } | null) => entry?.timestamp)
    .filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
  return stamps.length > 0 ? Math.max(...stamps) * 1000 : null
}

/** A JWT's claims, unverified: only ever read about a token we already trust. */
function jwtClaims(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as Record<string, unknown>
  } catch {
    return null
  }
}

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || undefined

/**
 * Signs in with Google, in a popup over the page you are on.
 *
 * The popup returns an ID token issued to Quizzr's Google client
 * (googleSignIn.ts); Supabase verifies it — Google's signature, our client id as
 * the audience, the nonce of this very attempt — and opens a normal session.
 * Nothing navigates: the page re-renders signed in. Nothing passes through the
 * Supabase domain, so Google's screens name Quizzr, and no client secret is
 * involved anywhere.
 *
 * `loginHint` pins the account a lapsed session belonged to, so signing back in
 * does not land on whichever account Google picks first; without it Google
 * always shows the account picker.
 *
 * MUST be called synchronously from the click (the popup opens before any
 * await).
 *
 * There is one way in. A build made without VITE_GOOGLE_CLIENT_ID cannot sign
 * anyone in, and says so on the button, rather than quietly falling back to a
 * different flow with different settings to keep alive.
 */
export async function signInWithGoogle(options: { loginHint?: string | undefined } = {}): Promise<void> {
  if (!GOOGLE_CLIENT_ID) {
    console.error('VITE_GOOGLE_CLIENT_ID is not set in this build (docs/google-sign-in.md).')
    throw new UserError(
      'Google sign-in is not set up on this site yet. Tell whoever runs Quizzr.',
      'ERR_GOOGLE_NOT_CONFIGURED',
    )
  }

  const token = await requestGoogleIdToken({
    clientId: GOOGLE_CLIENT_ID,
    hostedDomain: ALLOWED_EMAIL_DOMAIN,
    loginHint: options.loginHint,
    // Google answered after the popup looked closed: finish anyway, and the
    // page follows the session change.
    onLate: (late) => void completeSignIn(late).catch((e: unknown) => console.error(e)),
  })
  await completeSignIn(token)
}

async function completeSignIn({ idToken, nonce }: GoogleIdToken): Promise<void> {
  // A courtesy, so an outsider is told before an auth user is ever made for
  // them. The database checks the domain on everything regardless.
  const email = emailClaim(idToken)
  if (email && !email.endsWith(`@${ALLOWED_EMAIL_DOMAIN}`)) {
    throw new UserError(
      `${email} is not a @${ALLOWED_EMAIL_DOMAIN} account. Sign in with your campus account.`,
      'ERR_DOMAIN',
    )
  }

  const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: idToken, nonce })
  if (error) {
    console.error('signInWithIdToken failed', error)
    throw new UserError('Google sign-in did not go through. Try again.', 'ERR_ID_TOKEN')
  }
}

function emailClaim(idToken: string): string | null {
  const email = jwtClaims(idToken)?.email
  return typeof email === 'string' ? email.toLowerCase() : null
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
    handler(identityOf(session))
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
