/**
 * Acceptance test 44: illegal transition → ERR_ILLEGAL_TRANSITION; double-click
 * Next → one advance. Plus the §4.1 pause/resume timing rules.
 */

import { describe, expect, it } from 'vitest'
import { advance, isLegalTransition } from '@core/stateMachine.ts'
import type { SessionSnapshot } from '@core/stateMachine.ts'

const NOW = '2026-08-20T09:00:00.000Z'

function snapshot(overrides: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    state: 'LOBBY',
    pausedFromState: null,
    currentIndex: null,
    totalQuestions: 3,
    questionStartedAt: null,
    deadlineAt: null,
    pausedAt: null,
    pausedMsTotal: 0,
    pausedMsCurrentQuestion: 0,
    ...overrides,
  }
}

describe('transition table (§4.2)', () => {
  it('matches the PRD exactly for the states that matter', () => {
    expect(isLegalTransition('LOBBY', 'QUESTION_ACTIVE')).toBe(true)
    expect(isLegalTransition('LOBBY', 'SHOWING_STATS')).toBe(false)
    expect(isLegalTransition('QUESTION_ACTIVE', 'LEADERBOARD')).toBe(false)
    expect(isLegalTransition('SHOWING_STATS', 'ENDED')).toBe(true)
    expect(isLegalTransition('TRANSITION_COUNTDOWN', 'ENDED')).toBe(false)
    expect(isLegalTransition('LEADERBOARD', 'QUESTION_ACTIVE')).toBe(true)
    expect(isLegalTransition('ENDED', 'QUESTION_ACTIVE')).toBe(false)
    expect(isLegalTransition('ABANDONED', 'ENDED')).toBe(false)
  })
})

describe('optimistic concurrency (§4.3, test 44)', () => {
  it('rejects a stale caller with ERR_STALE_STATE, not a skipped question', () => {
    // The second click of a double-click arrives believing the session is still
    // in SHOWING_STATS. It must fail rather than advance a second time.
    const afterFirstClick = snapshot({ state: 'TRANSITION_COUNTDOWN', currentIndex: 0 })
    const result = advance(afterFirstClick, {
      action: 'NEXT',
      expectedFromState: 'SHOWING_STATS',
      now: NOW,
    })
    expect(result).toEqual({ ok: false, error: 'ERR_STALE_STATE' })
  })

  it('rejects an action the current state does not allow', () => {
    const result = advance(snapshot({ state: 'LOBBY' }), {
      action: 'REVEAL' as never,
      expectedFromState: 'LOBBY',
      now: NOW,
    })
    expect(result).toEqual({ ok: false, error: 'ERR_ILLEGAL_TRANSITION' })
  })

  it('refuses to advance past the last question', () => {
    const result = advance(
      snapshot({ state: 'SHOWING_STATS', currentIndex: 2, totalQuestions: 3 }),
      { action: 'NEXT', expectedFromState: 'SHOWING_STATS', now: NOW },
    )
    expect(result).toEqual({ ok: false, error: 'ERR_NO_MORE_QUESTIONS' })
  })

  it('refuses to start a session with no questions', () => {
    const result = advance(snapshot({ totalQuestions: 0 }), {
      action: 'START',
      expectedFromState: 'LOBBY',
      now: NOW,
    })
    expect(result).toEqual({ ok: false, error: 'ERR_NO_MORE_QUESTIONS' })
  })
})

describe('opening a question', () => {
  it('sets an absolute server deadline from the question time limit (§4.4)', () => {
    const result = advance(snapshot(), {
      action: 'START',
      expectedFromState: 'LOBBY',
      now: NOW,
      nextQuestionTimeLimitMs: 45_000,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.patch).toMatchObject({
      state: 'QUESTION_ACTIVE',
      currentIndex: 0,
      questionStartedAt: NOW,
      deadlineAt: '2026-08-20T09:00:45.000Z',
      pausedMsCurrentQuestion: 0,
    })
  })

  it('resets per-question paused time so an earlier pause does not credit a later question', () => {
    const result = advance(
      snapshot({
        state: 'TRANSITION_COUNTDOWN',
        currentIndex: 0,
        pausedMsTotal: 20_000,
        pausedMsCurrentQuestion: 20_000,
      }),
      {
        action: 'COUNTDOWN_ELAPSED',
        expectedFromState: 'TRANSITION_COUNTDOWN',
        now: NOW,
        nextQuestionTimeLimitMs: 30_000,
      },
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.patch.currentIndex).toBe(1)
    expect(result.patch.pausedMsCurrentQuestion).toBe(0)
    // The session-lifetime total is untouched — only the per-question counter
    // resets.
    expect(result.patch.pausedMsTotal).toBeUndefined()
  })
})

describe('closing a question', () => {
  it('marks correctness on close, never at submit time (§11)', () => {
    const result = advance(
      snapshot({ state: 'QUESTION_ACTIVE', currentIndex: 1, deadlineAt: NOW }),
      { action: 'FORCE_CLOSE', expectedFromState: 'QUESTION_ACTIVE', now: NOW },
    )

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.patch.state).toBe('SHOWING_STATS')
    expect(result.sideEffects).toEqual([
      { kind: 'SCORE_QUESTION', questionIndex: 1 },
      { kind: 'WRITE_REVEAL_PAYLOAD', questionIndex: 1 },
      { kind: 'RANK_SESSION' },
    ])
  })

  it('treats a deadline close, an all-answered close and a force close identically', () => {
    const base = snapshot({ state: 'QUESTION_ACTIVE', currentIndex: 0, deadlineAt: NOW })
    const outcomes = (['FORCE_CLOSE', 'DEADLINE_REACHED', 'ALL_ANSWERED'] as const).map((action) =>
      advance(base, { action, expectedFromState: 'QUESTION_ACTIVE', now: NOW }),
    )
    // Idempotent on (session, question, target state): whichever of the
    // watchdog, the trigger or the runner wins the race, the result is the same.
    expect(outcomes[0]).toEqual(outcomes[1])
    expect(outcomes[1]).toEqual(outcomes[2])
  })
})

describe('pause and resume (§4.1, §6.1)', () => {
  it('pushes the deadline out by exactly the paused interval', () => {
    const paused = snapshot({
      state: 'PAUSED',
      pausedFromState: 'QUESTION_ACTIVE',
      currentIndex: 0,
      deadlineAt: '2026-08-20T09:00:45.000Z',
      pausedAt: '2026-08-20T09:00:10.000Z',
    })

    const result = advance(paused, {
      action: 'RESUME',
      expectedFromState: 'PAUSED',
      now: '2026-08-20T09:00:40.000Z', // 30s paused
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.patch.state).toBe('QUESTION_ACTIVE')
    expect(result.patch.deadlineAt).toBe('2026-08-20T09:01:15.000Z')
    expect(result.patch.pausedMsCurrentQuestion).toBe(30_000)
    expect(result.patch.pausedMsTotal).toBe(30_000)
  })

  it('returns to the state it was paused from', () => {
    const paused = snapshot({
      state: 'PAUSED',
      pausedFromState: 'LEADERBOARD',
      pausedAt: NOW,
      currentIndex: 1,
    })
    const result = advance(paused, { action: 'RESUME', expectedFromState: 'PAUSED', now: NOW })
    expect(result.ok && result.patch.state).toBe('LEADERBOARD')
  })
})

describe('terminal states', () => {
  it('recomputes standings on END but not on ABANDON', () => {
    const ended = advance(snapshot({ state: 'SHOWING_STATS', currentIndex: 2 }), {
      action: 'END',
      expectedFromState: 'SHOWING_STATS',
      now: NOW,
    })
    expect(ended.ok && ended.sideEffects).toEqual([
      { kind: 'RANK_SESSION' },
      { kind: 'RECOMPUTE_STANDINGS' },
    ])

    // An abandoned session is not an absence, and the quiz is excluded for
    // everyone — so there is nothing to recompute (§6.4).
    const abandoned = advance(snapshot({ state: 'QUESTION_ACTIVE', currentIndex: 0 }), {
      action: 'ABANDON',
      expectedFromState: 'QUESTION_ACTIVE',
      now: NOW,
    })
    expect(abandoned.ok && abandoned.sideEffects).toEqual([])
  })

  it('accepts nothing once terminal', () => {
    for (const state of ['ENDED', 'ABANDONED'] as const) {
      const result = advance(snapshot({ state }), {
        action: 'NEXT',
        expectedFromState: state,
        now: NOW,
      })
      expect(result).toEqual({ ok: false, error: 'ERR_ILLEGAL_TRANSITION' })
    }
  })
})

/**
 * Stopping a session that never started.
 *
 * Reported as "there is no way to stop a quiz in lobby" — and §4.2 permitted it
 * all along, so the gap was that the panel never offered it. These assert the
 * rule the panel now relies on.
 */
/**
 * The lobby's terminal transitions.
 *
 * ABANDONED stays reachable because the idle watchdog uses it (§4.1). It is no
 * longer offered as an instructor control: abandoning keeps the section's slot,
 * so the section could never sit the quiz again, and deleting the session is
 * what stopping a lobby actually means.
 */
describe('abandoning from the lobby', () => {
  it('is legal, and ending is not', () => {
    expect(isLegalTransition('LOBBY', 'ABANDONED')).toBe(true)
    // Ending marks students out of the questions they were asked. From the
    // lobby that is nothing, so the model refuses it rather than inventing a
    // zero-question result.
    expect(isLegalTransition('LOBBY', 'ENDED')).toBe(false)
  })

  it('recomputes nothing, because an abandoned session is not an absence', () => {
    const result = advance(snapshot({ state: 'LOBBY' }), {
      action: 'ABANDON',
      expectedFromState: 'LOBBY',
      now: '2026-08-22T10:00:00.000Z',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.patch.state).toBe('ABANDONED')
    expect(result.patch.endedAt).toBe('2026-08-22T10:00:00.000Z')
    // No RANK_SESSION and no RECOMPUTE_STANDINGS: the quiz is excluded for
    // everyone in the section rather than counted as a miss (§6.4).
    expect(result.sideEffects).toEqual([])
  })
})

