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
