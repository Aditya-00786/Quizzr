/**
 * core/ — pure domain. State machine, per-question scoring, session ranking,
 * quiz-slot assembly, drop-lowest, cumulative standing, shuffle, roster
 * derivation, name similarity, validation.
 *
 * ZERO I/O, ZERO vendor imports (PRD §2.3, acceptance test 47).
 *
 * Both the live path (advance_session) and every recompute
 * (recompute_standings) go through this module, which is the only way a
 * retroactive void is guaranteed to reproduce the original numbers.
 */

export * from './types.ts'
export * from './stateMachine.ts'
export * from './scoring.ts'
export * from './ranking.ts'
export * from './quizSlots.ts'
export * from './standings.ts'
export * from './shuffle.ts'
export * from './roster.ts'
export * from './nameMatch.ts'
export * from './validation.ts'
export * from './ids.ts'
