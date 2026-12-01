/**
 * A quiz's length, from the times of the questions in its pool.
 */

import { describe, expect, it } from 'vitest'
import {
  estimateQuizDuration,
  formatDuration,
  paperDuration,
} from '@core/quizDuration.ts'

describe('estimateQuizDuration', () => {
  it('spans the quickest draw to the slowest, with a gap between each pair', () => {
    // Pool 30, 45, 60, 90 s; 2 questions each; 5 s between.
    expect(estimateQuizDuration([60_000, 30_000, 90_000, 45_000], 2, 5_000)).toEqual({
      minMs: 30_000 + 45_000 + 5_000,
      maxMs: 60_000 + 90_000 + 5_000,
      // The pool's average question (56.25 s) twice, plus one gap: what the
      // length-matching draw aims every section at.
      typicalMs: 112_500 + 5_000,
    })
  })

  it('is exact when every section sits the whole pool', () => {
    expect(estimateQuizDuration([30_000, 60_000], 2, 0)).toEqual({
      minMs: 90_000,
      maxMs: 90_000,
      typicalMs: 90_000,
    })
  })

  it('never counts more questions than the pool holds', () => {
    expect(estimateQuizDuration([30_000], 5, 5_000)).toEqual({
      minMs: 30_000,
      maxMs: 30_000,
      typicalMs: 30_000,
    })
  })

  it('has nothing to estimate for an empty pool', () => {
    expect(estimateQuizDuration([], 3, 5_000)).toBeNull()
  })
})

describe('paperDuration', () => {
  it('adds a dealt paper\'s times and the gaps between its questions', () => {
    expect(paperDuration([30_000, 45_000, 20_000], 5_000)).toBe(95_000 + 10_000)
    expect(paperDuration([], 5_000)).toBe(0)
  })
})

describe('describing a duration', () => {
  it('in minutes and seconds', () => {
    expect([45_000, 60_000, 100_000, 3_600_000].map(formatDuration)).toEqual([
      '45 s',
      '1 min',
      '1 min 40 s',
      '60 min',
    ])
  })
})
