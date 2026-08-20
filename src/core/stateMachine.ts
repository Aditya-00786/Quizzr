/**
 * The session state machine (PRD §4), implemented once as a pure reducer and
 * called by advance_session. No other code path may write sessions.state.
 *
 * Two properties the tests pin down:
 *   - expected_from_state gives optimistic concurrency, so a double-clicked
 *     "Next" returns ERR_STALE_STATE instead of skipping a question (§4.3).
 *   - the reducer is idempotent on (session, questionIndex, targetState), which
 *     is what makes a watchdog close and a dashboard close safe to race.
 */

import type {
  IsoTimestamp,
  PausableState,
  SessionState,
  TransitionAction,
} from './types.ts'

export type TransitionError =
  | 'ERR_ILLEGAL_TRANSITION'
  | 'ERR_STALE_STATE'
  | 'ERR_NO_MORE_QUESTIONS'
  | 'ERR_NOT_PAUSED'

export interface SessionSnapshot {
  state: SessionState
  pausedFromState: PausableState | null
  /** Zero-based index of the current question; null before the first start. */
  currentIndex: number | null
  totalQuestions: number
  questionStartedAt: IsoTimestamp | null
  deadlineAt: IsoTimestamp | null
  pausedAt: IsoTimestamp | null
  pausedMsTotal: number
  pausedMsCurrentQuestion: number
}

export interface TransitionRequest {
  action: TransitionAction
  /** Optimistic concurrency token (§4.3). */
  expectedFromState: SessionState
  now: IsoTimestamp
  /** Time limit of the question being started, from its frozen snapshot. */
  nextQuestionTimeLimitMs?: number
  /** Length of TRANSITION_COUNTDOWN, when one is used. */
  transitionCountdownMs?: number
}

/**
 * The fields advance_session writes. Only keys present are written, so a
 * transition that does not touch timing cannot accidentally clear a deadline.
 */
export interface SessionPatch {
  state: SessionState
  pausedFromState?: PausableState | null
  currentIndex?: number | null
  questionStartedAt?: IsoTimestamp | null
  deadlineAt?: IsoTimestamp | null
  nextQuestionStartAt?: IsoTimestamp | null
  pausedAt?: IsoTimestamp | null
  pausedMsTotal?: number
  pausedMsCurrentQuestion?: number
  startedAt?: IsoTimestamp
  endedAt?: IsoTimestamp
}

export type TransitionOutcome =
  | { ok: true; patch: SessionPatch; sideEffects: SideEffect[] }
  | { ok: false; error: TransitionError }

/**
 * Work the caller must perform after the state write lands. Returned as data
 * rather than executed here, because core/ does no I/O.
 */
export type SideEffect =
  | { kind: 'SCORE_QUESTION'; questionIndex: number }
  | { kind: 'WRITE_REVEAL_PAYLOAD'; questionIndex: number }
  | { kind: 'RANK_SESSION' }
  | { kind: 'RECOMPUTE_STANDINGS' }

const TERMINAL: SessionState[] = ['ENDED', 'ABANDONED']

/** §4.2, transcribed exactly. Anything absent here is illegal by construction. */
const LEGAL: Record<SessionState, SessionState[]> = {
  LOBBY: ['QUESTION_ACTIVE', 'ABANDONED'],
  QUESTION_ACTIVE: ['SHOWING_STATS', 'PAUSED', 'ABANDONED'],
  SHOWING_STATS: ['TRANSITION_COUNTDOWN', 'LEADERBOARD', 'PAUSED', 'ENDED'],
  TRANSITION_COUNTDOWN: ['QUESTION_ACTIVE', 'PAUSED'],
  PAUSED: ['QUESTION_ACTIVE', 'SHOWING_STATS', 'TRANSITION_COUNTDOWN', 'LEADERBOARD', 'ENDED'],
  LEADERBOARD: ['QUESTION_ACTIVE', 'ENDED'],
  ENDED: [],
  ABANDONED: [],
}

export function isLegalTransition(from: SessionState, to: SessionState): boolean {
  return LEGAL[from].includes(to)
}

function addMs(at: IsoTimestamp, ms: number): IsoTimestamp {
  return new Date(Date.parse(at) + ms).toISOString()
}

function diffMs(later: IsoTimestamp, earlier: IsoTimestamp): number {
  return Date.parse(later) - Date.parse(earlier)
}

export function advance(
  snapshot: SessionSnapshot,
  request: TransitionRequest,
): TransitionOutcome {
  const { action, expectedFromState, now } = request

  // Optimistic concurrency before anything else: a stale caller must not even
  // be evaluated against the transition table.
  if (snapshot.state !== expectedFromState) {
    return { ok: false, error: 'ERR_STALE_STATE' }
  }

  if (TERMINAL.includes(snapshot.state)) {
    return { ok: false, error: 'ERR_ILLEGAL_TRANSITION' }
  }

  switch (action) {
    case 'START':
      if (snapshot.state !== 'LOBBY') return illegal()
      if (snapshot.totalQuestions === 0) {
        return { ok: false, error: 'ERR_NO_MORE_QUESTIONS' }
      }
      return openQuestion(0, request, { startedAt: now })

    case 'FORCE_CLOSE':
    case 'DEADLINE_REACHED':
    case 'ALL_ANSWERED': {
      if (snapshot.state !== 'QUESTION_ACTIVE') return illegal()
      const index = snapshot.currentIndex ?? 0
      return {
        ok: true,
        patch: {
          state: 'SHOWING_STATS',
          deadlineAt: null,
          nextQuestionStartAt: null,
        },
        // Correctness is marked here, on close — never at submit time (§11).
        sideEffects: [
          { kind: 'SCORE_QUESTION', questionIndex: index },
          { kind: 'WRITE_REVEAL_PAYLOAD', questionIndex: index },
          { kind: 'RANK_SESSION' },
        ],
      }
    }

    case 'NEXT': {
      // From SHOWING_STATS this opens the countdown; from LEADERBOARD it opens
      // the next question directly (§4.2).
      const index = (snapshot.currentIndex ?? -1) + 1
      if (index >= snapshot.totalQuestions) {
        return { ok: false, error: 'ERR_NO_MORE_QUESTIONS' }
      }
      if (snapshot.state === 'SHOWING_STATS') {
        const countdownMs = request.transitionCountdownMs ?? 5000
        return {
          ok: true,
          patch: {
            state: 'TRANSITION_COUNTDOWN',
            nextQuestionStartAt: addMs(now, countdownMs),
          },
          sideEffects: [],
        }
      }
      if (snapshot.state === 'LEADERBOARD') {
        return openQuestion(index, request)
      }
      return illegal()
    }

    case 'COUNTDOWN_ELAPSED': {
      if (snapshot.state !== 'TRANSITION_COUNTDOWN') return illegal()
      const index = (snapshot.currentIndex ?? -1) + 1
      if (index >= snapshot.totalQuestions) {
        return { ok: false, error: 'ERR_NO_MORE_QUESTIONS' }
      }
      return openQuestion(index, request)
    }

    case 'SHOW_LEADERBOARD':
      if (snapshot.state !== 'SHOWING_STATS') return illegal()
      return { ok: true, patch: { state: 'LEADERBOARD' }, sideEffects: [] }

    case 'PAUSE': {
      if (!isPausable(snapshot.state)) return illegal()
      return {
        ok: true,
        patch: {
          state: 'PAUSED',
          pausedFromState: snapshot.state,
          pausedAt: now,
        },
        sideEffects: [],
      }
    }

    case 'RESUME': {
      if (snapshot.state !== 'PAUSED') return illegal()
      if (!snapshot.pausedFromState || !snapshot.pausedAt) {
        return { ok: false, error: 'ERR_NOT_PAUSED' }
      }
      const pausedMs = Math.max(0, diffMs(now, snapshot.pausedAt))
      const patch: SessionPatch = {
        state: snapshot.pausedFromState,
        pausedFromState: null,
        pausedAt: null,
        pausedMsTotal: snapshot.pausedMsTotal + pausedMs,
        pausedMsCurrentQuestion: snapshot.pausedMsCurrentQuestion + pausedMs,
      }
      // Resuming a live question pushes the deadline out by exactly the paused
      // interval, so pausing mid-question does not shorten it (§4.1, §6.1).
      if (snapshot.pausedFromState === 'QUESTION_ACTIVE' && snapshot.deadlineAt) {
        patch.deadlineAt = addMs(snapshot.deadlineAt, pausedMs)
      }
      if (snapshot.pausedFromState === 'TRANSITION_COUNTDOWN') {
        patch.nextQuestionStartAt = addMs(now, request.transitionCountdownMs ?? 5000)
      }
      return { ok: true, patch, sideEffects: [] }
    }

    case 'END': {
      if (!isLegalTransition(snapshot.state, 'ENDED')) return illegal()
      return {
        ok: true,
        patch: {
          state: 'ENDED',
          endedAt: now,
          deadlineAt: null,
          nextQuestionStartAt: null,
        },
        // On ENDED, standings are recomputed for the course (§4.3).
        sideEffects: [{ kind: 'RANK_SESSION' }, { kind: 'RECOMPUTE_STANDINGS' }],
      }
    }

    case 'ABANDON': {
      if (!isLegalTransition(snapshot.state, 'ABANDONED')) return illegal()
      // Deliberately no RECOMPUTE_STANDINGS: an abandoned session is not an
      // absence, and the quiz is excluded for everyone (§6.4).
      return {
        ok: true,
        patch: { state: 'ABANDONED', endedAt: now, deadlineAt: null },
        sideEffects: [],
      }
    }
  }

  return illegal()

  function illegal(): TransitionOutcome {
    return { ok: false, error: 'ERR_ILLEGAL_TRANSITION' }
  }

  function openQuestion(
    index: number,
    req: TransitionRequest,
    extra: Partial<SessionPatch> = {},
  ): TransitionOutcome {
    const timeLimitMs = req.nextQuestionTimeLimitMs ?? 45000
    return {
      ok: true,
      patch: {
        state: 'QUESTION_ACTIVE',
        currentIndex: index,
        questionStartedAt: req.now,
        deadlineAt: addMs(req.now, timeLimitMs),
        nextQuestionStartAt: null,
        pausedFromState: null,
        pausedAt: null,
        // Reset per-question paused time, so a pause during question 3 does not
        // credit question 4 (§6.1).
        pausedMsCurrentQuestion: 0,
        ...extra,
      },
      sideEffects: [],
    }
  }
}

function isPausable(state: SessionState): state is PausableState {
  return (
    state === 'QUESTION_ACTIVE' ||
    state === 'SHOWING_STATS' ||
    state === 'TRANSITION_COUNTDOWN' ||
    state === 'LEADERBOARD'
  )
}
