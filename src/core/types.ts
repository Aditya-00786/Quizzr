/**
 * Domain types. Pure data — no I/O, no vendor imports (PRD §2.3).
 *
 * Timestamps are ISO-8601 UTC strings on every boundary (§2.4), so these types
 * round-trip through JSON, JSONB, and any future backend without a Date-object
 * translation layer in the middle.
 */

export type IsoTimestamp = string

// ---------------------------------------------------------------------------
// Session state machine (§4.1)
// ---------------------------------------------------------------------------

export const SESSION_STATES = [
  'LOBBY',
  'QUESTION_ACTIVE',
  'SHOWING_STATS',
  'TRANSITION_COUNTDOWN',
  'LEADERBOARD',
  'PAUSED',
  'ENDED',
  'ABANDONED',
] as const

export type SessionState = (typeof SESSION_STATES)[number]

/** States a session can be paused from, and therefore resumed to. */
export type PausableState = Extract<
  SessionState,
  'QUESTION_ACTIVE' | 'SHOWING_STATS' | 'TRANSITION_COUNTDOWN' | 'LEADERBOARD'
>

export const TRANSITION_ACTIONS = [
  'START',
  'FORCE_CLOSE',
  'DEADLINE_REACHED',
  'ALL_ANSWERED',
  'NEXT',
  'SHOW_LEADERBOARD',
  'PAUSE',
  'RESUME',
  'COUNTDOWN_ELAPSED',
  'END',
  'ABANDON',
] as const

export type TransitionAction = (typeof TRANSITION_ACTIONS)[number]

// ---------------------------------------------------------------------------
// Delivery snapshot (§11)
// ---------------------------------------------------------------------------

/**
 * `session_questions.snapshot` — wording, time limit and base points frozen at
 * delivery, so editing a bank next semester cannot corrupt this semester's
 * analytics.
 *
 * Note what is NOT here: correctness. The key stays on question_options, which
 * students hold no privilege on, and published bank versions are immutable — so
 * a snapshot has nothing to gain from carrying it, and everything to lose.
 * get_active_question() serves this object almost verbatim — field by field,
 * which is what keeps explanationMd off the phones while a question is open.
 */
export interface SessionQuestionSnapshot {
  textMd: string
  timeLimitMs: number
  basePoints: number
  options: Array<{
    optionId: string
    orderIndex: number
    textMd: string
  }>
  /**
   * The author's explanation, frozen with the wording. It gives the answer away,
   * so it is read only where the answer is already out: the projector's stats
   * screen (staff-only rows), the phones' answer screen (through the reveal
   * payload, written when the question closes) and a student's breakdown after
   * publishing. Absent on snapshots dealt before explanations existed.
   */
  explanationMd?: string | null
}

// ---------------------------------------------------------------------------
// Scoring (§6)
// ---------------------------------------------------------------------------

/** One student's answer to one question, as the scorer sees it. */
export interface AnswerRecord {
  studentId: string
  questionId: string
  optionId: string
  serverReceivedAt: IsoTimestamp
}

/** Everything about a delivered question that scoring depends on. */
export interface QuestionScoringContext {
  questionId: string
  correctOptionIds: string[]
  basePoints: number
  timeLimitMs: number
  questionStartedAt: IsoTimestamp
  /** Milliseconds the session spent PAUSED during THIS question (§6.1). */
  pausedMs: number
  /** Voided questions contribute nothing to any track (§6.6). */
  voided: boolean
}

/** Scoring parameters, per bank (§6.1). */
export interface ScoringParams {
  /** Default 0.5 — at that value a correct answer at the buzzer still earns 50%. */
  speedWeight: number
  /** Default 300ms, deducted before the speed decay is applied. */
  latencyGraceMs: number
}

export const DEFAULT_SCORING_PARAMS: ScoringParams = {
  speedWeight: 0.5,
  latencyGraceMs: 300,
}

export interface ScoredAnswer {
  studentId: string
  questionId: string
  optionId: string
  elapsedMs: number
  isCorrect: boolean
  pointsAwarded: number
}

// ---------------------------------------------------------------------------
// Session results (§6.2, §6.3)
// ---------------------------------------------------------------------------

export interface ParticipantInput {
  studentId: string
  displayName: string
}

export interface SessionResult {
  studentId: string
  displayName: string
  correctCount: number
  totalPoints: number
  /** Summed over CORRECT answers only (§6.2). */
  totalTimeMs: number
  sessionRank: number
  sessionMarks: number | null
}

export interface SessionMarksConfig {
  perQuizMarksEnabled: boolean
  /** null → marks are the raw correct count (§6.3). */
  perQuizMaxMarks: number | null
}

// ---------------------------------------------------------------------------
// Quiz slots and standings (§6.4)
// ---------------------------------------------------------------------------

/** One section's delivery of a quiz. */
export interface DeliveryInput {
  sessionId: string
  sectionId: string
  state: SessionState
  /** True when every question in the delivery has been voided (§6.4). */
  fullyVoided: boolean
}

export interface QuizInput {
  quizId: string
  /** Used as the final, deterministic drop-order tiebreak (§6.4 step 2). */
  quizDate: IsoTimestamp
  countsTowardStandings: boolean
  deleted: boolean
  deliveries: DeliveryInput[]
}

export interface SectionMembership {
  sectionId: string
  fromAt: IsoTimestamp
  /** null → current. */
  toAt: IsoTimestamp | null
}

export interface StudentInput {
  studentId: string
  displayName: string
  /** Ordered oldest-first. A move preserves history (§3.4.3). */
  sectionHistory: SectionMembership[]
}

/** A per-session result, keyed by session, as stored in session_participants. */
export interface DeliveryResult {
  sessionId: string
  studentId: string
  correctCount: number
  totalPoints: number
  totalTimeMs: number
  sessionRank: number
}

export interface QuizSlot {
  quizId: string
  quizDate: IsoTimestamp
  sessionId: string | null
  correctCount: number
  totalPoints: number
  totalTimeMs: number
  sessionRank: number
  /** True when the student's own section delivered it but they did not attend. */
  absent: boolean
}

export interface StandingsConfig {
  dropLowestN: number
  /** 'student' excludes quizzes not yet delivered by every section (§7.4). */
  audience: 'staff' | 'student'
}

export interface StandingRow {
  studentId: string
  displayName: string
  quizzesEligible: number
  quizzesAttended: number
  quizzesDropped: number
  droppedQuizIds: string[]
  cumCorrect: number
  cumPoints: number
  meanRank: number | null
  standing: number
  /** The §6.5 shadow ranking: correct count alone, speed ignored. */
  accuracyOnlyRank: number
}

// ---------------------------------------------------------------------------
// Banks (§9.2)
// ---------------------------------------------------------------------------

export interface OptionDraft {
  optionId: string
  orderIndex: number
  textMd: string
  isCorrect: boolean
}

export interface QuestionDraft {
  questionId: string
  orderIndex: number
  textMd: string
  options: OptionDraft[]
  /**
   * How long this question stays open, set by its author: a harder question
   * gets longer. Copied into the session snapshot when a section is dealt it.
   */
  timeLimitMs: number
  /** Why the answer is right. Shown once the answer is out, never before. */
  explanationMd: string | null
}
