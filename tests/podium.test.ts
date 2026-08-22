import { describe, expect, it } from 'vitest'
import {
  PODIUM_CAPACITY,
  podiumDisplayOrder,
  podiumHeight,
  splitPodium,
  type PodiumEntry,
} from '../src/core/podium.ts'

function row(rank: number, displayName: string, correctCount = 3): PodiumEntry {
  return { rank, displayName, correctCount, deliveredCount: 5 }
}

describe('splitting a leaderboard into a podium', () => {
  it('puts ranks 1-3 on the steps and the rest below', () => {
    const { steps, rest, crowded } = splitPodium([
      row(1, 'Asha'),
      row(2, 'Bilal'),
      row(3, 'Chandni'),
      row(4, 'Dev'),
      row(5, 'Esha'),
    ])

    expect(steps.map((s) => s.rank)).toEqual([1, 2, 3])
    expect(steps.map((s) => s.entries[0]!.displayName)).toEqual(['Asha', 'Bilal', 'Chandni'])
    expect(rest.map((r) => r.displayName)).toEqual(['Dev', 'Esha'])
    expect(crowded).toBe(false)
  })

  /**
   * The reason this is not `rows.slice(0, 3)`. Two students tied for first are
   * both rank 1 and nobody is rank 2 — slicing would have printed the third
   * student as "2nd", awarding a place that was never earned.
   */
  it('leaves the second step empty when two students tie for first', () => {
    const { steps, rest } = splitPodium([
      row(1, 'Asha'),
      row(1, 'Bilal'),
      row(3, 'Chandni'),
      row(4, 'Dev'),
    ])

    expect(steps.map((s) => s.rank)).toEqual([1, 3])
    expect(steps[0]!.entries.map((e) => e.displayName)).toEqual(['Asha', 'Bilal'])
    expect(steps[1]!.entries.map((e) => e.displayName)).toEqual(['Chandni'])
    expect(rest.map((r) => r.displayName)).toEqual(['Dev'])
  })

  it('handles a tie for second, which removes third entirely', () => {
    const { steps, rest } = splitPodium([
      row(1, 'Asha'),
      row(2, 'Bilal'),
      row(2, 'Chandni'),
      row(4, 'Dev'),
    ])

    expect(steps.map((s) => s.rank)).toEqual([1, 2])
    expect(steps[1]!.entries).toHaveLength(2)
    expect(rest.map((r) => r.displayName)).toEqual(['Dev'])
  })

  it('handles three sharing first, with no second or third at all', () => {
    const { steps, rest } = splitPodium([
      row(1, 'Asha'),
      row(1, 'Bilal'),
      row(1, 'Chandni'),
      row(4, 'Dev'),
    ])

    expect(steps).toHaveLength(1)
    expect(steps[0]!.rank).toBe(1)
    expect(steps[0]!.entries).toHaveLength(3)
    expect(rest.map((r) => r.displayName)).toEqual(['Dev'])
  })

  it('flags a top three too crowded to draw, so the caller can fall back', () => {
    // Early in a quiz everyone correct on question one can genuinely tie.
    const tied = Array.from({ length: PODIUM_CAPACITY + 1 }, (_, i) => row(1, `Student ${i}`))
    expect(splitPodium(tied).crowded).toBe(true)

    const justFits = Array.from({ length: PODIUM_CAPACITY }, (_, i) => row(1, `Student ${i}`))
    expect(splitPodium(justFits).crowded).toBe(false)
  })

  it('copes with fewer than three students', () => {
    expect(splitPodium([]).steps).toEqual([])
    expect(splitPodium([]).rest).toEqual([])

    const one = splitPodium([row(1, 'Asha')])
    expect(one.steps).toHaveLength(1)
    expect(one.rest).toEqual([])
  })

  it('carries the score through untouched', () => {
    const { steps } = splitPodium([{ rank: 1, displayName: 'Asha', correctCount: 4, deliveredCount: 5 }])
    expect(steps[0]!.entries[0]).toEqual({
      rank: 1,
      displayName: 'Asha',
      correctCount: 4,
      deliveredCount: 5,
    })
  })
})

describe('podium presentation', () => {
  it('orders the steps second, first, third — how a podium is built', () => {
    const { steps } = splitPodium([row(1, 'Asha'), row(2, 'Bilal'), row(3, 'Chandni')])
    expect(podiumDisplayOrder(steps).map((s) => s.rank)).toEqual([2, 1, 3])
  })

  it('closes the gap rather than leaving a hole where second would be', () => {
    const { steps } = splitPodium([row(1, 'Asha'), row(1, 'Bilal'), row(3, 'Chandni')])
    expect(podiumDisplayOrder(steps).map((s) => s.rank)).toEqual([1, 3])
  })

  it('makes first the tallest step', () => {
    expect(podiumHeight(1)).toBeGreaterThan(podiumHeight(2))
    expect(podiumHeight(2)).toBeGreaterThan(podiumHeight(3))
  })
})
