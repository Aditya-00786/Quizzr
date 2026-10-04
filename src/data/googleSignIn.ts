/**
 * Google's sign-in in a popup, driven from Quizzr's own button.
 *
 * The popup is plain OpenID Connect: it asks Google for an ID token
 * (response_type=id_token), and Google sends it back to /auth/google.html — a
 * static page on Quizzr's own domain that hands the token to this tab and closes.
 * Supabase then verifies the token and opens a session (auth.ts).
 *
 * Why not Google's own script: its ID-token button is drawn by Google and cannot
 * be restyled, and its code client, which can be driven from any button, forces
 * Google's consent screen on every single sign-in. This needs neither, and no
 * client secret: the ID token is bound to this attempt by a nonce instead.
 *
 * The token travels back over a BroadcastChannel rather than window.opener. Google
 * is moving its sign-in pages to a policy (Cross-Origin-Opener-Policy) that cuts
 * the popup's link to its opener; a same-origin channel does not depend on it.
 */

import { UserError } from './client.ts'

export const GOOGLE_CHANNEL = 'quizzr-google-sign-in'
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
/** How long a sign-in that was given up on may still finish, if Google answers late. */
const LATE_WINDOW_MS = 2 * 60 * 1000

export interface GoogleIdToken {
  idToken: string
  /** The raw nonce; Google saw only its SHA-256, and Supabase checks the pair. */
  nonce: string
}

interface RelayMessage {
  state?: string | null
  idToken?: string | null
  error?: string | null
}

function randomString(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function centredFeatures(width: number, height: number): string {
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2))
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2))
  return `popup,width=${width},height=${height},left=${left},top=${top}`
}

/**
 * Opens Google's sign-in and resolves with an ID token for this attempt.
 *
 * MUST be called synchronously from the click: the popup is opened before the
 * first await, because browsers block one opened later. It starts blank and is
 * pointed at Google once the nonce is hashed.
 *
 * Rejects with a UserError: ERR_GOOGLE_POPUP_BLOCKED, ERR_GOOGLE_CANCELLED (the
 * popup was closed or the person declined — not worth a message),
 * ERR_GOOGLE_DENIED, ERR_GOOGLE_UNAVAILABLE.
 *
 * Closing is judged from popup.closed plus a short grace period, which a future
 * opener policy could make report "closed" early. So a token that arrives after
 * a cancel is still handed to `onLate` for a while, and the sign-in completes.
 */
export function requestGoogleIdToken(options: {
  clientId: string
  hostedDomain: string
  loginHint?: string | undefined
  onLate: (token: GoogleIdToken) => void
}): Promise<GoogleIdToken> {
  const popup = window.open('', 'quizzr-google', centredFeatures(480, 640))
  if (!popup) {
    return Promise.reject(
      new UserError(
        'Your browser blocked the Google sign-in window. Allow pop-ups for this site, then press the button again.',
        'ERR_GOOGLE_POPUP_BLOCKED',
      ),
    )
  }

  if (typeof BroadcastChannel === 'undefined' || !crypto.subtle) {
    popup.close()
    return Promise.reject(
      new UserError('This browser cannot sign in with Google here. Try an up-to-date browser.', 'ERR_GOOGLE_UNAVAILABLE'),
    )
  }

  const state = randomString()
  const nonce = randomString()
  const channel = new BroadcastChannel(GOOGLE_CHANNEL)

  return new Promise<GoogleIdToken>((resolve, reject) => {
    let settled = false
    let closedAt: number | null = null

    const finish = () => {
      window.clearInterval(watch)
      window.clearTimeout(lateTimer)
      channel.close()
    }
    // Once given up on, keep listening a while for a late answer.
    const lateTimer = window.setTimeout(finish, LATE_WINDOW_MS)

    channel.onmessage = (event: MessageEvent<RelayMessage>) => {
      const message = event.data
      if (!message || message.state !== state) return // another attempt's answer
      finish()
      if (message.idToken) {
        const token = { idToken: message.idToken, nonce }
        if (settled) options.onLate(token)
        else {
          settled = true
          resolve(token)
        }
        return
      }
      if (settled) return
      settled = true
      if (message.error) console.warn('Google sign-in returned', message.error)
      reject(
        message.error === 'access_denied'
          ? new UserError('Google sign-in was cancelled.', 'ERR_GOOGLE_CANCELLED')
          : new UserError('Google could not sign you in. Try again.', 'ERR_GOOGLE_DENIED'),
      )
    }

    const watch = window.setInterval(() => {
      if (settled || !popup.closed) return
      closedAt ??= Date.now()
      // A moment's grace: the relay page closes itself right after posting.
      if (Date.now() - closedAt < 1500) return
      settled = true
      window.clearInterval(watch)
      reject(new UserError('Google sign-in was cancelled.', 'ERR_GOOGLE_CANCELLED'))
    }, 400)

    void sha256Hex(nonce).then(
      (hashedNonce) => {
        const params = new URLSearchParams({
          client_id: options.clientId,
          redirect_uri: `${window.location.origin}/auth/google.html`,
          response_type: 'id_token',
          scope: 'openid email profile',
          state,
          // Google puts this in the token; Supabase hashes the raw nonce and
          // compares, so a token minted for another attempt is refused.
          nonce: hashedNonce,
          // Only campus accounts in the picker. A hint, not a check.
          hd: options.hostedDomain,
          ...(options.loginHint ? { login_hint: options.loginHint } : { prompt: 'select_account' }),
        })
        try {
          popup.location.replace(`${AUTH_URL}?${params.toString()}`)
        } catch {
          // The popup was closed in the meantime; the watcher reports it.
        }
      },
      () => {
        if (settled) return
        settled = true
        finish()
        popup.close()
        reject(new UserError('Could not start Google sign-in. Try again.', 'ERR_GOOGLE_UNAVAILABLE'))
      },
    )
  })
}
