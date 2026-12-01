/**
 * The phone's side of the focus rules: when the rules run, what counts as
 * leaving, how reports are ordered, and how a suspension is explained.
 */

import { describe, expect, it } from 'vitest'
import {
  focusRulesApply,
  isAway,
  leaveNotice,
  nextFocusSeq,
  suspendReasonLabel,
  suspendReasonSentence,
} from '@core/focusRules.ts'

describe('focusRulesApply', () => {
  it('runs from Start until the end', () => {
    for (const state of ['QUESTION_ACTIVE', 'SHOWING_STATS', 'TRANSITION_COUNTDOWN', 'LEADERBOARD', 'PAUSED']) {
      expect(focusRulesApply(state)).toBe(true)
    }
  })

  it('does not run before the start, after the end, or with no state yet', () => {
    for (const state of ['LOBBY', 'ENDED', 'ABANDONED', null, undefined]) {
      expect(focusRulesApply(state)).toBe(false)
    }
  })
})

describe('isAway', () => {
  const here = { hidden: false, focused: true, fullscreenSupported: true, fullscreen: true }

  it('is here when visible, focused and in full screen', () => {
    expect(isAway(here)).toBe(false)
  })

  it('counts a hidden page, a lost focus, or leaving full screen as away', () => {
    expect(isAway({ ...here, hidden: true })).toBe(true)
    expect(isAway({ ...here, focused: false })).toBe(true)
    expect(isAway({ ...here, fullscreen: false })).toBe(true)
  })

  it('does not ask for full screen where the device cannot do it (iPhone)', () => {
    expect(isAway({ hidden: false, focused: true, fullscreenSupported: false, fullscreen: false })).toBe(false)
    expect(isAway({ hidden: true, focused: true, fullscreenSupported: false, fullscreen: false })).toBe(true)
  })
})

describe('nextFocusSeq', () => {
  it('is the time when the time has moved on', () => {
    expect(nextFocusSeq(1000, 5000)).toBe(5000)
  })

  it('still increases within one millisecond, or when the clock steps back', () => {
    expect(nextFocusSeq(5000, 5000)).toBe(5001)
    expect(nextFocusSeq(5000, 4000)).toBe(5001)
  })

  it('is always above zero, which the server reserves for reading without reporting', () => {
    expect(nextFocusSeq(0, 0)).toBeGreaterThan(0)
  })
})

describe('explaining a suspension', () => {
  it('gives the instructor the reason with the limit', () => {
    expect(suspendReasonLabel('AWAY_TOO_LONG', 10_000, 3)).toBe('Away more than 10 s')
    expect(suspendReasonLabel('LEFT_TOO_OFTEN', 10_000, 3)).toBe('Left more than 3 times')
    expect(suspendReasonLabel('LEFT_TOO_OFTEN', 10_000, 1)).toBe('Left more than 1 time')
  })

  it('tells the student why, in a sentence', () => {
    expect(suspendReasonSentence('AWAY_TOO_LONG', 15_000, 3)).toBe(
      'You were away from the quiz for more than 15 seconds.',
    )
    expect(suspendReasonSentence('LEFT_TOO_OFTEN', 10_000, 2)).toBe('You left the quiz more than 2 times.')
  })
})

describe('leaveNotice', () => {
  it('counts the leaves used against those allowed', () => {
    expect(leaveNotice(1, 3)).toBe('You left the quiz. That was 1 of 3 allowed.')
  })

  it('warns plainly when the next leave is the one that suspends', () => {
    expect(leaveNotice(3, 3)).toContain('leave again and your quiz is suspended')
  })
})
