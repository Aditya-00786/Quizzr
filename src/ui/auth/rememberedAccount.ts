/**
 * The campus account last signed in on this browser, kept until someone signs
 * out on purpose.
 *
 * Its presence while signed out is what "your session expired" means: nobody
 * chose to leave, so the session lapsed — at its maximum age, by the server
 * refusing it, or after a reset. It also pins the account when they sign back
 * in, so Google does not quietly pick a different one.
 *
 * localStorage, so a deliberate sign-out in one tab forgets it for all of them.
 */

const ACCOUNT_KEY = 'quizzr:last-account'

export function rememberAccount(email: string) {
  try {
    localStorage.setItem(ACCOUNT_KEY, email)
  } catch {
    /* storage unavailable */
  }
}

export function forgetAccount() {
  try {
    localStorage.removeItem(ACCOUNT_KEY)
  } catch {
    /* storage unavailable */
  }
}

/** The account whose session lapsed on this browser, if one did. */
export function lapsedAccount(): string | null {
  try {
    return localStorage.getItem(ACCOUNT_KEY)
  } catch {
    return null
  }
}
