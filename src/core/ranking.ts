/**
 * Ranking primitives, shared by session rank (§6.2), cumulative standing
 * (§6.4) and the accuracy-only shadow rank (§6.5).
 *
 * A note on ties, because the PRD reads two ways. §6.2 ends its tiebreak chain
 * with display_name, which would make every rank unique; but §8.4 asks for
 * "all students tied at rank 10" and §6.5 for "all students tied at the cutoff,
 * even if the list runs longer than N". Those only mean something if genuine
 * ties share a rank.
 *
 * So: rank is competition-style over the SCORE keys, and display_name orders
 * rows *within* a tie for presentation. Two students with identical scores get
 * the same rank and both appear at the cutoff — which is the behaviour that
 * keeps a contested bonus boundary defensible.
 */

export type Comparator<T> = (a: T, b: T) => number

export function byNumberDesc<T>(key: (item: T) => number): Comparator<T> {
  return (a, b) => key(b) - key(a)
}

export function byNumberAsc<T>(key: (item: T) => number): Comparator<T> {
  return (a, b) => key(a) - key(b)
}

export function byStringAsc<T>(key: (item: T) => string): Comparator<T> {
  return (a, b) => {
    const x = key(a)
    const y = key(b)
    return x < y ? -1 : x > y ? 1 : 0
  }
}

export function chain<T>(...comparators: Comparator<T>[]): Comparator<T> {
  return (a, b) => {
    for (const cmp of comparators) {
      const result = cmp(a, b)
      if (result !== 0) return result
    }
    return 0
  }
}

export interface Ranked<T> {
  item: T
  rank: number
}

/**
 * Competition ranking (1, 2, 2, 4). `scoreKeys` decide the rank; `displayOrder`
 * only settles presentation order inside a tie and never affects the number.
 */
export function competitionRank<T>(
  items: readonly T[],
  scoreKeys: Comparator<T>,
  displayOrder: Comparator<T>,
): Ranked<T>[] {
  const sorted = [...items].sort(chain(scoreKeys, displayOrder))
  const out: Ranked<T>[] = []

  let currentRank = 0
  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i]!
    const previous = i > 0 ? sorted[i - 1]! : undefined
    if (previous === undefined || scoreKeys(previous, item) !== 0) {
      currentRank = i + 1
    }
    out.push({ item, rank: currentRank })
  }

  return out
}

/**
 * Everyone at or above `topN`, extended downwards to include every row tied
 * with the last one inside the cut (§6.5, §8.4). Breaking such a tie
 * arbitrarily is precisely what looks unfair when marks are attached.
 */
export function topNWithTies<T>(ranked: readonly Ranked<T>[], topN: number): Ranked<T>[] {
  if (topN <= 0) return []
  const boundary = ranked.filter((r) => r.rank <= topN)
  if (boundary.length === 0) return []
  const lastRank = Math.max(...boundary.map((r) => r.rank))
  return ranked.filter((r) => r.rank <= lastRank)
}
