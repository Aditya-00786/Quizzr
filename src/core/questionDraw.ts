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
 *   3. Match the length. Each question carries its own time, so two papers of
 *      the same count can run very different lengths. Within the choice steps 1
 *      and 2 allow, swap questions to bring the paper's total time close to the
 *      other sections' (see balanceLength below). Freshness is never traded for
 *      it: a swap is only ever fresh-for-fresh, or reused-for-equally-reused.
 *   4. Shuffle what was chosen. That order is then frozen for the section, so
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
  /**
   * Each pool question's time limit. With it, the draw also matches the
   * paper's length to the other sections' (rule 3); without it, length is not
   * considered.
   */
  timeLimitMsByQuestion?: ReadonlyMap<string, number> | undefined
  /**
   * The papers already dealt to OTHER sections of this quiz: how long each runs
   * and how many questions it has. The target is their length per question,
   * times this section's count — per question, so a redraw after the count
   * changes does not chase papers dealt under the old count.
   */
  otherPapers?: ReadonlyArray<{ lengthMs: number; questionCount: number }> | undefined
}

export type DrawError =
  | 'ERR_COUNT_EXCEEDS_POOL'
  | 'ERR_MANUAL_WRONG_COUNT'
  | 'ERR_MANUAL_NOT_IN_POOL'
  | 'ERR_MANUAL_DUPLICATE'

export type DrawResult =
  | {
      ok: true
      questionIds: string[]
      reusedCount: number
      manual: boolean
      /** The paper's total time, when times were given. */
      lengthMs?: number
      /** What the draw aimed its length at, when times were given. */
      targetLengthMs?: number
    }
  | { ok: false; error: DrawError }

/**
 * How close is close enough: within 5 seconds or 5% of the target, whichever
 * is larger. The draw stops improving there rather than at the exact best, so
 * which balanced paper a section gets is still left to chance.
 */
export function lengthTolerance(targetMs: number): number {
  return Math.max(5_000, targetMs * 0.05)
}

/**
 * The length a section's paper should have. With other sections already dealt,
 * theirs, per question; for the first section, the pool's average question —
 * the length that leaves the rest of the pool able to match it.
 */
export function targetPaperLength(input: {
  questionCount: number
  poolTimesMs: readonly number[]
  otherPapers: ReadonlyArray<{ lengthMs: number; questionCount: number }>
}): number {
  const others = input.otherPapers.filter((p) => p.questionCount > 0)
  const perQuestion =
    others.length > 0
      ? others.reduce((sum, p) => sum + p.lengthMs / p.questionCount, 0) / others.length
      : input.poolTimesMs.reduce((sum, t) => sum + t, 0) / Math.max(1, input.poolTimesMs.length)
  return Math.round(perQuestion * input.questionCount)
}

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
      // Left exactly as chosen; its length is reported, and it counts toward
      // the target the drawn sections aim for.
      ...(input.timeLimitMsByQuestion
        ? { lengthMs: manual.reduce((sum, id) => sum + (input.timeLimitMsByQuestion!.get(id) ?? 0), 0) }
        : {}),
    }
  }

  const unused = pool.filter((id) => (usageByQuestion.get(id) ?? 0) === 0)
  let chosen = take(unused, Math.min(questionCount, unused.length), random)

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

  const times = input.timeLimitMsByQuestion
  if (!times) {
    return {
      ok: true,
      questionIds: shuffle(chosen, random),
      reusedCount: chosen.filter((id) => (usageByQuestion.get(id) ?? 0) > 0).length,
      manual: false,
    }
  }

  const timeOf = (id: string) => times.get(id) ?? 0
  const targetLengthMs = targetPaperLength({
    questionCount,
    poolTimesMs: pool.map(timeOf),
    otherPapers: input.otherPapers ?? [],
  })
  chosen = balanceLength({
    chosen,
    pool,
    tierOf: (id) => usageByQuestion.get(id) ?? 0,
    timeOf,
    targetMs: targetLengthMs,
    random,
  })

  return {
    ok: true,
    questionIds: shuffle(chosen, random),
    reusedCount: chosen.filter((id) => (usageByQuestion.get(id) ?? 0) > 0).length,
    manual: false,
    lengthMs: chosen.reduce((sum, id) => sum + timeOf(id), 0),
    targetLengthMs,
  }
}

/**
 * Rule 3: bring a paper's total time near the target without giving up any
 * freshness.
 *
 * A swap exchanges a chosen question for an unchosen one of the SAME tier —
 * the same number of other sections have had it — so the paper keeps exactly
 * as many fresh questions, and exactly the same reuse, as the random pick had.
 * Swaps are tried in random order and the first that helps is taken; the search
 * stops once the paper is within tolerance, or when no swap helps. So the
 * result is still a random paper, just one of the right length.
 *
 * When freshness and length pull apart — the questions left unused are all
 * short, say — freshness wins, and the paper is as close as it can get.
 */
function balanceLength(input: {
  chosen: readonly string[]
  pool: readonly string[]
  tierOf: (id: string) => number
  timeOf: (id: string) => number
  targetMs: number
  random: () => number
}): string[] {
  const { pool, tierOf, timeOf, targetMs, random } = input
  const chosen = [...input.chosen]
  const tolerance = lengthTolerance(targetMs)
  let total = chosen.reduce((sum, id) => sum + timeOf(id), 0)

  // Each swap strictly shrinks the gap, so this ends; the cap is a backstop.
  for (let round = 0; round < 10_000 && Math.abs(total - targetMs) > tolerance; round++) {
    const inPaper = new Set(chosen)
    const outside = shuffle(
      pool.filter((id) => !inPaper.has(id)),
      random,
    )
    let swapped = false
    search: for (const i of shuffle(
      chosen.map((_, index) => index),
      random,
    )) {
      const current = chosen[i]!
      for (const candidate of outside) {
        if (tierOf(candidate) !== tierOf(current)) continue
        const next = total - timeOf(current) + timeOf(candidate)
        if (Math.abs(next - targetMs) < Math.abs(total - targetMs)) {
          chosen[i] = candidate
          total = next
          swapped = true
          break search
        }
      }
    }
    if (!swapped) break
  }
  return chosen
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
