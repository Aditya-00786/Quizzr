/**
 * Splitting a leaderboard into a podium and the rest.
 *
 * Pure, and here rather than in the component, because the interesting part is
 * ties. Ranks are competition ranks (ranking.ts): two students on equal points
 * are both rank 1 and nobody is rank 2. So "the top three" is NOT the first
 * three rows —
 *
 *   ranks 1, 1, 3      two on the top step, an empty second step
 *   ranks 1, 1, 1, 4   three sharing first, no second or third at all
 *   ranks 1, 2, 2, 4   one first, two seconds, no third
 *
 * — and a component that sliced `rows[0..2]` would invent a second place for
 * someone who tied for first, which is worse than showing no podium at all.
 * Grouping by rank keeps the display honest about what was actually achieved.
 */

export interface PodiumEntry {
  rank: number
  displayName: string
  correctCount: number
  deliveredCount: number
}

export interface PodiumStep {
  rank: 1 | 2 | 3
  /** Everyone who holds this rank. Usually one; more when there is a tie. */
  entries: PodiumEntry[]
}

export interface PodiumSplit {
  /** Steps that exist, in rank order. A rank nobody holds is absent. */
  steps: PodiumStep[]
  /** Ranks 4 and beyond, in the order given. */
  rest: PodiumEntry[]
  /**
   * True when a podium would be a worse rendering than a plain list — too many
   * people are tied inside the top three for three steps to hold them legibly.
   * The caller falls back to rows.
   */
  crowded: boolean
}

/**
 * A podium of three steps has room for a little tying, not a lot. Above this
 * many people in the top three, the steps stop being readable and the list is
 * the better answer. Six is two per step.
 */
export const PODIUM_CAPACITY = 6

export function splitPodium(rows: readonly PodiumEntry[]): PodiumSplit {
  const top = rows.filter((r) => r.rank <= 3)
  const rest = rows.filter((r) => r.rank > 3)

  const steps: PodiumStep[] = []
  for (const rank of [1, 2, 3] as const) {
    const entries = top.filter((r) => r.rank === rank)
    if (entries.length > 0) steps.push({ rank, entries })
  }

  return { steps, rest, crowded: top.length > PODIUM_CAPACITY }
}

/**
 * Left-to-right order for a podium: second, first, third, as a podium is
 * actually built. Ranks nobody holds are simply missing, so a tie for first
 * yields two columns rather than a gap where second place would be.
 */
export function podiumDisplayOrder(steps: readonly PodiumStep[]): PodiumStep[] {
  const place = { 2: 0, 1: 1, 3: 2 } as const
  return [...steps].sort((a, b) => place[a.rank] - place[b.rank])
}

/** Relative heights of the three steps, tallest first. */
export function podiumHeight(rank: 1 | 2 | 3): number {
  return rank === 1 ? 1 : rank === 2 ? 0.72 : 0.55
}
