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
 *
 * Selecting and submitting are separate steps. A tap chooses an option and can
 * be changed; a deliberate Submit sends it and is final. Only the submission
 * locks anything — a selection the student is still thinking about must not.
 *
 * The map can also be seeded from the server (`hydrated`), so a reload or a
 * change of device does not lose what was already submitted.
 */

export interface AnswerProgress {
  /** questionId → the option chosen but not yet sent. Freely changeable. */
  selected: Record<string, string>
  /** questionId → the option submitted, while the round trip is outstanding. */
  sending: Record<string, string>
  /** questionId → the option the SERVER accepted. Never set optimistically. */
  accepted: Record<string, string>
  /** questionId → the error code from the most recent refusal. */
  refused: Record<string, string>
}

export const noAnswers: AnswerProgress = {
  selected: {},
  sending: {},
  accepted: {},
  refused: {},
}

export type AnswerEvent =
  /** Answers the SERVER already holds for this student, read back on mount. */
  | { kind: 'hydrated'; answers: Array<{ questionId: string; optionId: string }> }
  | { kind: 'selected'; questionId: string; optionId: string }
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
    case 'hydrated': {
      // Local state wins on conflict. This lands asynchronously, so it can
      // arrive after the student has already tapped or submitted something —
      // and what is in flight now is newer than what the server had when asked.
      const fromServer: Record<string, string> = {}
      for (const answer of event.answers) fromServer[answer.questionId] = answer.optionId
      return {
        selected: { ...fromServer, ...state.selected },
        sending: state.sending,
        accepted: { ...fromServer, ...state.accepted },
        refused: state.refused,
      }
    }

    case 'selected':
      // Ignored once the answer is away: an accepted answer is final, and a tap
      // landing mid-flight must not change what the Submit button will send.
      if (state.accepted[event.questionId] || state.sending[event.questionId]) return state
      return {
        selected: { ...state.selected, [event.questionId]: event.optionId },
        sending: state.sending,
        accepted: state.accepted,
        // Choosing again clears the previous complaint about this question.
        refused: without(state.refused, event.questionId),
      }

    case 'sending':
      return {
        selected: { ...state.selected, [event.questionId]: event.optionId },
        sending: { ...state.sending, [event.questionId]: event.optionId },
        accepted: state.accepted,
        refused: without(state.refused, event.questionId),
      }

    case 'accepted':
      return {
        selected: state.selected,
        // No longer in flight. The lock is carried by `accepted` from here on,
        // which is what keeps it scoped to this question and no other.
        sending: without(state.sending, event.questionId),
        accepted: { ...state.accepted, [event.questionId]: event.optionId },
        refused: without(state.refused, event.questionId),
      }

    case 'refused':
      return {
        // The choice survives a refusal, so a retry is one tap on Submit and
        // not a re-read of the whole question.
        selected: state.selected,
        sending: without(state.sending, event.questionId),
        accepted: state.accepted,
        refused: { ...state.refused, [event.questionId]: event.reason },
      }
  }
}

export interface QuestionAnswerState {
  /** Chosen, not yet sent. The Submit button appears once this is set. */
  selectedOptionId: string | null
  sendingOptionId: string | null
  acceptedOptionId: string | null
  refusedReason: string | null
  /**
   * Options stop responding once the answer is away — in flight or accepted
   * (§8.2). A selection alone does NOT lock: the student may change their mind
   * right up until they press Submit.
   */
  locked: boolean
  /** The server has it. The question is hidden from here until it closes. */
  submitted: boolean
}

export function answerStateFor(
  state: AnswerProgress,
  questionId: string | null,
): QuestionAnswerState {
  if (questionId === null) {
    return {
      selectedOptionId: null,
      sendingOptionId: null,
      acceptedOptionId: null,
      refusedReason: null,
      locked: false,
      submitted: false,
    }
  }
  const sendingOptionId = state.sending[questionId] ?? null
  const acceptedOptionId = state.accepted[questionId] ?? null
  return {
    selectedOptionId: state.selected[questionId] ?? null,
    sendingOptionId,
    acceptedOptionId,
    refusedReason: state.refused[questionId] ?? null,
    locked: sendingOptionId !== null || acceptedOptionId !== null,
    submitted: acceptedOptionId !== null,
  }
}
