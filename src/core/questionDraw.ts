/**
 * Choosing which questions a section actually sits.
 *
 * The bank version bound to a quiz is a POOL. Each section gets its own draw of
 * `questionCount` from that pool, and the draw deliberately avoids questions
 * another section of the same quiz has already been given — so that a paper
 * leaking out of the first room is worth as little as possible in the next one.
 *
 * The rule, in order:
 *
 *   1. Take as many as possible from questions no other section has been given.
 *   2. If that runs short, top up from the ones already used — preferring those
 *      used by the FEWEST sections so far.
 *   3. Shuffle what was chosen. That order is then frozen for the section, so
 *      the instructor can follow it on the control panel.
 *
 * Worked example (the one this was specified from): pool of 18, five questions
 * per quiz, four sections.
 *
 *   section 1 -> 5 unused          13 remain unused
 *   section 2 -> 5 unused           8 remain unused
 *   section 3 -> 5 unused           3 remain unused
 *   section 4 -> 3 unused + 2 reused, the reused ones taken from the 15 that
 *                have been out once
 *
 * So no two sections share anything until the pool is exhausted. Compare pure
 * random drawing, which at this size would hand each pair of sections about 1.4
 * questions in common from the start (N²/P = 25/18).
 *
 * The consequence worth stating: zero overlap needs
 *
 *   pool >= questionCount * numberOfSections
 *
 * Below that, reuse is arithmetic, not a bug — 4 x 5 = 20 does not fit in 18.
 *
 * Step 2 exists because the alternative — refusing to deliver a full quiz once
 * the pool is dry — would mean a section sitting fewer questions than another,
 * and every section sitting the same NUMBER is what keeps marks on one scale
 * (§6.3 divides by what was delivered).
 */

export interface DrawInput {
  /** Every question in the bound bank version. Order here is not significant. */
  pool: readonly string[]
  /** How many this section sits. Must be <= pool.length. */
  questionCount: number
  /**
   * For each question, how many OTHER sections of this quiz have already been
   * given it. Absent means zero. Built from the sessions that already exist.
   */
  usageByQuestion: ReadonlyMap<string, number>
  /**
   * The instructor's explicit choice for this section, if they made one. When
   * present it replaces the draw entirely — but it is still shuffled, and it is
   * still validated against the pool and the count.
   */
  manual?: readonly string[] | undefined
  /** Injected so a draw is reproducible under test. */
  random: () => number
}

export type DrawError =
  | 'ERR_COUNT_EXCEEDS_POOL'
  | 'ERR_MANUAL_WRONG_COUNT'
  | 'ERR_MANUAL_NOT_IN_POOL'
  | 'ERR_MANUAL_DUPLICATE'

export type DrawResult =
  | { ok: true; questionIds: string[]; reusedCount: number; manual: boolean }
  | { ok: false; error: DrawError }

/**
 * Fisher-Yates over a copy, using the injected source.
 *
 * Not shuffleOptionsForStudent: that one is deterministic from a student and a
 * question, because a student reloading their phone must see the same order
 * twice (§5.2). This one is genuinely random and used once, at the moment the
 * section's paper is fixed.
 */
function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const a = out[i]!
    const b = out[j]!
    out[i] = b
    out[j] = a
  }
  return out
}

/** Random pick of `count` from `from`, without replacement. */
function take<T>(from: readonly T[], count: number, random: () => number): T[] {
  return shuffle(from, random).slice(0, count)
}

export function drawQuestionsForSection(input: DrawInput): DrawResult {
  const { pool, questionCount, usageByQuestion, manual, random } = input

  if (questionCount > pool.length) {
    // Unsatisfiable at any point in the quiz's life, so it is rejected when the
    // quiz is configured rather than when a section is opened.
    return { ok: false, error: 'ERR_COUNT_EXCEEDS_POOL' }
  }

  if (manual !== undefined) {
    if (manual.length !== questionCount) return { ok: false, error: 'ERR_MANUAL_WRONG_COUNT' }
    if (new Set(manual).size !== manual.length) return { ok: false, error: 'ERR_MANUAL_DUPLICATE' }
    const inPool = new Set(pool)
    if (manual.some((id) => !inPool.has(id))) return { ok: false, error: 'ERR_MANUAL_NOT_IN_POOL' }

    return {
      ok: true,
      // Shuffled like any other draw: the delivered order is decided here and
      // frozen, and there is one ordering path rather than two.
      questionIds: shuffle(manual, random),
      reusedCount: manual.filter((id) => (usageByQuestion.get(id) ?? 0) > 0).length,
      manual: true,
    }
  }

  const unused = pool.filter((id) => (usageByQuestion.get(id) ?? 0) === 0)
  const chosen = take(unused, Math.min(questionCount, unused.length), random)

  const shortfall = questionCount - chosen.length
  if (shortfall > 0) {
    // Top up from what has been out already, least-used first. With four
    // sections this rarely differs from picking at random; with more, it stops
    // one unlucky question being the reused one every single time.
    const taken = new Set(chosen)
    const reusable = pool.filter((id) => !taken.has(id))

    const byUsage = new Map<number, string[]>()
    for (const id of reusable) {
      const uses = usageByQuestion.get(id) ?? 0
      const tier = byUsage.get(uses)
      if (tier) tier.push(id)
      else byUsage.set(uses, [id])
    }

    for (const uses of [...byUsage.keys()].sort((a, b) => a - b)) {
      if (chosen.length >= questionCount) break
      const need = questionCount - chosen.length
      chosen.push(...take(byUsage.get(uses)!, need, random))
    }
  }

  return {
    ok: true,
    questionIds: shuffle(chosen, random),
    reusedCount: chosen.filter((id) => (usageByQuestion.get(id) ?? 0) > 0).length,
    manual: false,
  }
}

/**
 * How many sections must already exist before any question is reused, for a
 * given pool and count. Used to tell an instructor, while they are configuring
 * the quiz, whether their pool is big enough for the sections they have.
 */
export function sectionsBeforeReuse(poolSize: number, questionCount: number): number {
  if (questionCount <= 0) return 0
  return Math.floor(poolSize / questionCount)
}
