/**
 * The focus rules, as the phone needs to know them.
 *
 * From Start until the quiz ends, a student is expected to stay on the quiz
 * page — in full screen wherever the device allows it. Leaving (another app or
 * tab, another window, or out of full screen) for longer than the quiz's limit,
 * or more often than it allows, suspends them until an instructor reinstates
 * them.
 *
 * The server applies the rules (report_focus, apply_focus_rules in
 * 20261201120000_focus_rules.sql). What is here only decides what the phone
 * reports and how it explains the outcome; changing it suspends nobody.
 */

/**
 * The states the rules apply in: from Start to the end. Mirrors the server's
 * focus_rules_apply(); the server's is the one that counts.
 */
const RULE_STATES = new Set([
  'QUESTION_ACTIVE',
  'SHOWING_STATS',
  'TRANSITION_COUNTDOWN',
  'LEADERBOARD',
  'PAUSED',
])

export function focusRulesApply(state: string | null | undefined): boolean {
  return state !== null && state !== undefined && RULE_STATES.has(state)
}

/** Absences shorter than this are not counted: a flicker of focus is not leaving. */
export const MIN_COUNTED_ABSENCE_MS = 2000

export interface PageFocus {
  /** The page is not on screen: another app or tab, or the phone is locked. */
  hidden: boolean
  /** The window has the keyboard and pointer: false when another window does. */
  focused: boolean
  /** This browser can put a page in full screen. iPhones cannot. */
  fullscreenSupported: boolean
  fullscreen: boolean
}

/**
 * Whether the student has left the quiz. Out of full screen counts as left
 * wherever full screen is possible — beside another window, a page can be read
 * without ever being hidden or losing focus.
 */
export function isAway(page: PageFocus): boolean {
  return page.hidden || !page.focused || (page.fullscreenSupported && !page.fullscreen)
}

/**
 * The next report's sequence number: the time, kept strictly increasing so two
 * reports in the same millisecond, or a clock stepped back, still order.
 */
export function nextFocusSeq(last: number, now: number): number {
  return Math.max(Math.floor(now), last + 1)
}

export type SuspendReason = 'AWAY_TOO_LONG' | 'LEFT_TOO_OFTEN'

/** Whole seconds, for a limit held in milliseconds. */
export function limitSeconds(ms: number): number {
  return Math.round(ms / 1000)
}

/** For the instructor's list: "Away more than 10 s", "Left more than 3 times". */
export function suspendReasonLabel(
  reason: SuspendReason | null,
  awayLimitMs: number,
  maxLeaves: number,
): string {
  switch (reason) {
    case 'AWAY_TOO_LONG':
      return `Away more than ${limitSeconds(awayLimitMs)} s`
    case 'LEFT_TOO_OFTEN':
      return `Left more than ${maxLeaves} ${maxLeaves === 1 ? 'time' : 'times'}`
    default:
      return 'Suspended'
  }
}

/** For the student, on the suspended screen. */
export function suspendReasonSentence(
  reason: SuspendReason | null,
  awayLimitMs: number,
  maxLeaves: number,
): string {
  switch (reason) {
    case 'AWAY_TOO_LONG':
      return `You were away from the quiz for more than ${limitSeconds(awayLimitMs)} seconds.`
    case 'LEFT_TOO_OFTEN':
      return `You left the quiz more than ${maxLeaves} ${maxLeaves === 1 ? 'time' : 'times'}.`
    default:
      return 'You left the quiz.'
  }
}

/**
 * Said once the student is back from an absence that counted: how many of the
 * allowed leaves they have used, and plainly when the next one is the last.
 */
export function leaveNotice(leaveCount: number, maxLeaves: number): string {
  if (leaveCount >= maxLeaves) {
    return `You left the quiz. That was ${leaveCount} of ${maxLeaves} allowed — leave again and your quiz is suspended.`
  }
  return `You left the quiz. That was ${leaveCount} of ${maxLeaves} allowed.`
}
