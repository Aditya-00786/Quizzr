/**
 * A student's answer progress through one session, keyed by question.
 *
 * This exists because getting it wrong is a P0. The phone cannot read `answers`
 * back (§3.7), so it must remember locally what it has sent and what the server
 * accepted — and every piece of that memory has to be per-question. A single
 * "an answer is in flight" flag reads correctly for one question and then locks
 * the student out of the next one, because nothing clears it when the instructor
 * advances. That is exactly the shape of "a student who could not answer a
 * question they were present for", which the runbook lists as a P0.
 *
 * So the keying is the invariant, and it lives here rather than in component
 * state: pure, and cheap to test the transition that broke.
 */

export interface AnswerProgress {
  /** questionId → the option tapped, while the round trip is outstanding. */
  sending: Record<string, string>
  /** questionId → the option the SERVER accepted. Never set optimistically. */
  accepted: Record<string, string>
  /** questionId → the error code from the most recent refusal. */
  refused: Record<string, string>
}

export const noAnswers: AnswerProgress = { sending: {}, accepted: {}, refused: {} }

export type AnswerEvent =
  | { kind: 'sending'; questionId: string; optionId: string }
  | { kind: 'accepted'; questionId: string; optionId: string }
  | { kind: 'refused'; questionId: string; reason: string }

function without(map: Record<string, string>, key: string): Record<string, string> {
  if (!(key in map)) return map
  const next = { ...map }
  delete next[key]
  return next
}

export function applyAnswerEvent(state: AnswerProgress, event: AnswerEvent): AnswerProgress {
  switch (event.kind) {
    case 'sending':
      return {
        sending: { ...state.sending, [event.questionId]: event.optionId },
        accepted: state.accepted,
        // A fresh attempt clears the previous complaint about this question.
        refused: without(state.refused, event.questionId),
      }

    case 'accepted':
      return {
        // No longer in flight. The lock is carried by `accepted` from here on,
        // which is what keeps it scoped to this question and no other.
        sending: without(state.sending, event.questionId),
        accepted: { ...state.accepted, [event.questionId]: event.optionId },
        refused: without(state.refused, event.questionId),
      }

    case 'refused':
      return {
        // Released, so the student can try again if there is still time.
        sending: without(state.sending, event.questionId),
        accepted: state.accepted,
        refused: { ...state.refused, [event.questionId]: event.reason },
      }
  }
}

export interface QuestionAnswerState {
  sendingOptionId: string | null
  acceptedOptionId: string | null
  refusedReason: string | null
  /** Options must stop responding once a tap is in flight or accepted (§8.2). */
  locked: boolean
}

export function answerStateFor(
  state: AnswerProgress,
  questionId: string | null,
): QuestionAnswerState {
  if (questionId === null) {
    return { sendingOptionId: null, acceptedOptionId: null, refusedReason: null, locked: false }
  }
  const sendingOptionId = state.sending[questionId] ?? null
  const acceptedOptionId = state.accepted[questionId] ?? null
  return {
    sendingOptionId,
    acceptedOptionId,
    refusedReason: state.refused[questionId] ?? null,
    locked: sendingOptionId !== null || acceptedOptionId !== null,
  }
}
