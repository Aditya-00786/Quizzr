import { describe, expect, it } from 'vitest'
import {
  answerStateFor,
  applyAnswerEvent,
  noAnswers,
  type AnswerProgress,
} from '../src/core/answerState.ts'

const Q1 = 'question-1'
const Q2 = 'question-2'
const A = 'option-a'
const B = 'option-b'

function answer(state: AnswerProgress, questionId: string, optionId: string): AnswerProgress {
  return applyAnswerEvent(
    applyAnswerEvent(state, { kind: 'sending', questionId, optionId }),
    { kind: 'accepted', questionId, optionId },
  )
}

describe('choosing, then submitting', () => {
  it('does not lock anything when an option is merely chosen', () => {
    const state = applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: A })
    const q1 = answerStateFor(state, Q1)

    expect(q1.selectedOptionId).toBe(A)
    // The whole point: a choice is not a commitment.
    expect(q1.locked).toBe(false)
    expect(q1.submitted).toBe(false)
    expect(q1.sendingOptionId).toBeNull()
  })

  it('lets the student change their mind before submitting', () => {
    const state = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: A }),
      { kind: 'selected', questionId: Q1, optionId: B },
    )

    expect(answerStateFor(state, Q1).selectedOptionId).toBe(B)
    expect(answerStateFor(state, Q1).locked).toBe(false)
  })

  it('ignores a tap that lands after the answer is away', () => {
    const sent = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: A }),
      { kind: 'sending', questionId: Q1, optionId: A },
    )
    // A tap racing the round trip must not change what was sent.
    const raced = applyAnswerEvent(sent, { kind: 'selected', questionId: Q1, optionId: B })
    expect(answerStateFor(raced, Q1).selectedOptionId).toBe(A)

    const done = applyAnswerEvent(sent, { kind: 'accepted', questionId: Q1, optionId: A })
    const after = applyAnswerEvent(done, { kind: 'selected', questionId: Q1, optionId: B })
    expect(answerStateFor(after, Q1).acceptedOptionId).toBe(A)
    expect(answerStateFor(after, Q1).selectedOptionId).toBe(A)
  })

  it('marks the answer submitted only once the server accepts', () => {
    const sending = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: A }),
      { kind: 'sending', questionId: Q1, optionId: A },
    )
    // In flight: locked, but the question is NOT hidden yet — nothing is
    // confirmed, and a refusal has to be able to put them back on it.
    expect(answerStateFor(sending, Q1).locked).toBe(true)
    expect(answerStateFor(sending, Q1).submitted).toBe(false)

    const accepted = applyAnswerEvent(sending, { kind: 'accepted', questionId: Q1, optionId: A })
    expect(answerStateFor(accepted, Q1).submitted).toBe(true)
  })

  it('keeps the choice after a refusal so a retry is one tap', () => {
    const refused = applyAnswerEvent(
      applyAnswerEvent(
        applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: A }),
        { kind: 'sending', questionId: Q1, optionId: A },
      ),
      { kind: 'refused', questionId: Q1, reason: 'ERR_NETWORK' },
    )
    const q1 = answerStateFor(refused, Q1)

    expect(q1.selectedOptionId).toBe(A)
    expect(q1.locked).toBe(false)
    expect(q1.submitted).toBe(false)
    expect(q1.refusedReason).toBe('ERR_NETWORK')
  })

  it('does not carry a choice onto the next question', () => {
    const state = applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: A })

    expect(answerStateFor(state, Q2).selectedOptionId).toBeNull()
    expect(answerStateFor(state, Q2).locked).toBe(false)
  })
})

describe('restoring what the server already holds', () => {
  it('treats a hydrated answer as submitted, so the verdict survives a reload', () => {
    const state = applyAnswerEvent(noAnswers, {
      kind: 'hydrated',
      answers: [{ questionId: Q1, optionId: A }],
    })
    const q1 = answerStateFor(state, Q1)

    expect(q1.acceptedOptionId).toBe(A)
    expect(q1.submitted).toBe(true)
    expect(q1.locked).toBe(true)
  })

  /**
   * Hydration is asynchronous, so it can land after the student has already
   * acted. What is in flight now is newer than what the server had when asked,
   * and must not be overwritten by it.
   */
  it('does not overwrite an answer submitted since the request went out', () => {
    const local = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'sending', questionId: Q1, optionId: B }),
      { kind: 'accepted', questionId: Q1, optionId: B },
    )
    const merged = applyAnswerEvent(local, {
      kind: 'hydrated',
      answers: [{ questionId: Q1, optionId: A }],
    })

    expect(answerStateFor(merged, Q1).acceptedOptionId).toBe(B)
  })

  it('does not overwrite a selection the student is still considering', () => {
    const local = applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: B })
    const merged = applyAnswerEvent(local, {
      kind: 'hydrated',
      answers: [{ questionId: Q1, optionId: A }],
    })

    expect(answerStateFor(merged, Q1).selectedOptionId).toBe(B)
  })

  it('fills only the questions it was given', () => {
    const state = applyAnswerEvent(noAnswers, {
      kind: 'hydrated',
      answers: [{ questionId: Q1, optionId: A }],
    })

    expect(answerStateFor(state, Q2).submitted).toBe(false)
    expect(answerStateFor(state, Q2).locked).toBe(false)
  })

  it('is a no-op when the server has nothing', () => {
    const state = applyAnswerEvent(noAnswers, { kind: 'hydrated', answers: [] })
    expect(state).toEqual(noAnswers)
  })
})

describe('answer progress, per question', () => {
  it('locks the options the moment a tap is in flight', () => {
    const state = applyAnswerEvent(noAnswers, { kind: 'sending', questionId: Q1, optionId: A })
    const q1 = answerStateFor(state, Q1)

    expect(q1.locked).toBe(true)
    expect(q1.sendingOptionId).toBe(A)
    // "Submitted" is the server's word, not the tap's (§8.2).
    expect(q1.acceptedOptionId).toBeNull()
  })

  it('keeps the question locked once the server accepts', () => {
    const q1 = answerStateFor(answer(noAnswers, Q1, A), Q1)

    expect(q1.locked).toBe(true)
    expect(q1.acceptedOptionId).toBe(A)
    // No longer in flight — the lock is carried by the acceptance.
    expect(q1.sendingOptionId).toBeNull()
  })

  /**
   * The regression. A student answered question 1, the instructor advanced, and
   * every option on question 2 was disabled with the spinner still showing —
   * because "an answer is in flight" was one flag for the whole session rather
   * than one per question, and nothing cleared it on success.
   */
  it('leaves the next question unlocked after the previous one was answered', () => {
    const state = answer(noAnswers, Q1, A)
    const q2 = answerStateFor(state, Q2)

    expect(q2.locked).toBe(false)
    expect(q2.sendingOptionId).toBeNull()
    expect(q2.acceptedOptionId).toBeNull()
    expect(q2.refusedReason).toBeNull()

    // And answering it does not disturb the first.
    const both = answer(state, Q2, B)
    expect(answerStateFor(both, Q1).acceptedOptionId).toBe(A)
    expect(answerStateFor(both, Q2).acceptedOptionId).toBe(B)
  })

  it('does not carry a refusal onto the next question either', () => {
    const state = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'sending', questionId: Q1, optionId: A }),
      { kind: 'refused', questionId: Q1, reason: 'ERR_LATE' },
    )

    expect(answerStateFor(state, Q1).refusedReason).toBe('ERR_LATE')
    expect(answerStateFor(state, Q2).refusedReason).toBeNull()
  })

  it('releases the lock when the server refuses, so a retry is possible', () => {
    const state = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'sending', questionId: Q1, optionId: A }),
      { kind: 'refused', questionId: Q1, reason: 'ERR_BAD_OPTION' },
    )
    const q1 = answerStateFor(state, Q1)

    expect(q1.locked).toBe(false)
    expect(q1.sendingOptionId).toBeNull()
  })

  it('clears the previous refusal when the student tries again', () => {
    const refused = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'sending', questionId: Q1, optionId: A }),
      { kind: 'refused', questionId: Q1, reason: 'ERR_BAD_OPTION' },
    )
    const retry = applyAnswerEvent(refused, { kind: 'sending', questionId: Q1, optionId: B })
    const q1 = answerStateFor(retry, Q1)

    expect(q1.refusedReason).toBeNull()
    expect(q1.sendingOptionId).toBe(B)
    expect(q1.locked).toBe(true)
  })

  it('reports nothing, and locks nothing, when no question is open', () => {
    const state = answer(noAnswers, Q1, A)
    const none = answerStateFor(state, null)

    expect(none.locked).toBe(false)
    expect(none.acceptedOptionId).toBeNull()
  })

  it('treats the progress map as immutable', () => {
    const before = answer(noAnswers, Q1, A)
    const snapshot = JSON.stringify(before)
    answer(before, Q2, B)

    expect(JSON.stringify(before)).toBe(snapshot)
    expect(noAnswers.accepted).toEqual({})
  })
})

describe('a selection submitted for the student when the question closed', () => {
  it('becomes their answer, and says so', () => {
    // Chose B, never pressed Submit; the server submitted it at the close.
    const chose = applyAnswerEvent(noAnswers, { kind: 'selected', questionId: Q1, optionId: B })
    const closed = applyAnswerEvent(chose, { kind: 'autoSubmitted', questionId: Q1, optionId: B })
    const q1 = answerStateFor(closed, Q1)

    expect(q1.acceptedOptionId).toBe(B)
    expect(q1.submitted).toBe(true)
    expect(q1.autoSubmitted).toBe(true)
  })

  it('never overrides an answer the student submitted themselves', () => {
    const submitted = answer(noAnswers, Q1, A)
    const late = applyAnswerEvent(submitted, { kind: 'autoSubmitted', questionId: Q1, optionId: B })
    const q1 = answerStateFor(late, Q1)

    expect(q1.acceptedOptionId).toBe(A)
    expect(q1.autoSubmitted).toBe(false)
  })

  it('clears a refusal, such as a Submit pressed too late', () => {
    // Pressed Submit after the deadline: refused. The selection made in time
    // was submitted for them anyway.
    const refused = applyAnswerEvent(
      applyAnswerEvent(noAnswers, { kind: 'sending', questionId: Q1, optionId: A }),
      { kind: 'refused', questionId: Q1, reason: 'ERR_LATE' },
    )
    const closed = applyAnswerEvent(refused, { kind: 'autoSubmitted', questionId: Q1, optionId: A })
    const q1 = answerStateFor(closed, Q1)

    expect(q1.refusedReason).toBeNull()
    expect(q1.sendingOptionId).toBeNull()
    expect(q1.acceptedOptionId).toBe(A)
  })

  it('touches only its own question', () => {
    const closed = applyAnswerEvent(noAnswers, { kind: 'autoSubmitted', questionId: Q1, optionId: A })
    expect(answerStateFor(closed, Q2).autoSubmitted).toBe(false)
    expect(answerStateFor(closed, Q2).locked).toBe(false)
  })
})
