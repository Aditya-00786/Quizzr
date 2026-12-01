import { describe, expect, it } from 'vitest'
import {
  drawQuestionsForSection,
  lengthTolerance,
  sectionsBeforeReuse,
  targetPaperLength,
  type DrawInput,
} from '../src/core/questionDraw.ts'

/** A deterministic stand-in for Math.random, so a draw is reproducible. */
function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const pool18 = Array.from({ length: 18 }, (_, i) => `q${i + 1}`)

function draw(
  pool: readonly string[],
  questionCount: number,
  usage: Record<string, number> = {},
  extra: Partial<DrawInput> = {},
) {
  return drawQuestionsForSection({
    pool,
    questionCount,
    usageByQuestion: new Map(Object.entries(usage)),
    random: seeded(7),
    ...extra,
  })
}

/** Runs the whole quiz: each section drawn in turn, accumulating usage. */
function runSections(pool: readonly string[], questionCount: number, sections: number) {
  const usage = new Map<string, number>()
  const papers: string[][] = []

  for (let s = 0; s < sections; s++) {
    const result = drawQuestionsForSection({
      pool,
      questionCount,
      usageByQuestion: usage,
      random: seeded(100 + s),
    })
    if (!result.ok) throw new Error(result.error)
    papers.push(result.questionIds)
    for (const id of result.questionIds) usage.set(id, (usage.get(id) ?? 0) + 1)
  }

  return { papers, usage }
}

describe('drawing a section paper from the pool', () => {
  it('gives a section the number of questions the quiz asks for', () => {
    const result = draw(pool18, 5)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.questionIds).toHaveLength(5)
    expect(new Set(result.questionIds).size).toBe(5)
    expect(result.questionIds.every((id) => pool18.includes(id))).toBe(true)
  })

  it('refuses a count the pool cannot satisfy', () => {
    const result = draw(['q1', 'q2'], 5)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe('ERR_COUNT_EXCEEDS_POOL')
  })

  it('takes only unused questions while unused ones remain', () => {
    // Twelve already out; six untouched; a draw of five must come entirely from
    // those six.
    const usage: Record<string, number> = {}
    for (const id of pool18.slice(0, 12)) usage[id] = 1

    const result = draw(pool18, 5, usage)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.reusedCount).toBe(0)
    expect(result.questionIds.every((id) => pool18.slice(12).includes(id))).toBe(true)
  })

  /**
   * The specified example, end to end: pool of 18, five per quiz, four sections.
   * Three sections get wholly fresh papers; the fourth takes the last three
   * unused and reuses two.
   */
  it('exhausts the pool across sections before reusing anything', () => {
    const { papers } = runSections(pool18, 5, 4)

    const firstThree = papers.slice(0, 3).flat()
    expect(new Set(firstThree).size).toBe(15) // no repeat at all across 1-3

    // Section 4: the three left over, plus two that have been out once.
    const seenBefore = new Set(firstThree)
    const fresh = papers[3]!.filter((id) => !seenBefore.has(id))
    const reused = papers[3]!.filter((id) => seenBefore.has(id))
    expect(fresh).toHaveLength(3)
    expect(reused).toHaveLength(2)
  })

  it('never gives one section the same question twice, even when reusing', () => {
    const { papers } = runSections(pool18, 5, 4)
    for (const paper of papers) expect(new Set(paper).size).toBe(paper.length)
  })

  it('keeps every section on the same number of questions once the pool is dry', () => {
    // Six sections of five from eighteen: reuse is arithmetic, but nobody sits a
    // short paper — marks divide by what was delivered (§6.3), so a short paper
    // would put that section on a different scale.
    const { papers } = runSections(pool18, 5, 6)
    for (const paper of papers) expect(paper).toHaveLength(5)
  })

  it('spreads reuse across the pool rather than hammering one question', () => {
    // Eight sections of five from a pool of ten: 40 deliveries over 10
    // questions, so a perfectly even spread is four each.
    const pool10 = Array.from({ length: 10 }, (_, i) => `q${i + 1}`)
    const { usage } = runSections(pool10, 5, 8)

    const counts = pool10.map((id) => usage.get(id) ?? 0)
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
  })

  it('reports how many of a paper were reused', () => {
    const usage: Record<string, number> = {}
    for (const id of pool18.slice(0, 16)) usage[id] = 1

    const result = draw(pool18, 5, usage)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    // Two untouched left, so three had to come from the used pile.
    expect(result.reusedCount).toBe(3)
  })

  it('shuffles, so the delivered order is not the bank order', () => {
    // Draw the whole pool, so the SET is fixed and only order can differ.
    const result = draw(pool18, 18)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.questionIds).not.toEqual(pool18)
    expect([...result.questionIds].sort()).toEqual([...pool18].sort())
  })
})

describe('an instructor choosing the questions by hand', () => {
  it('delivers exactly what was chosen', () => {
    const manual = ['q4', 'q9', 'q1', 'q12', 'q7']
    const result = draw(pool18, 5, {}, { manual })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect([...result.questionIds].sort()).toEqual([...manual].sort())
    expect(result.manual).toBe(true)
  })

  it('rejects the wrong number of questions', () => {
    const result = draw(pool18, 5, {}, { manual: ['q1', 'q2'] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe('ERR_MANUAL_WRONG_COUNT')
  })

  it('rejects a question that is not in the bound version', () => {
    const result = draw(pool18, 5, {}, { manual: ['q1', 'q2', 'q3', 'q4', 'not-in-pool'] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe('ERR_MANUAL_NOT_IN_POOL')
  })

  it('rejects the same question chosen twice', () => {
    const result = draw(pool18, 5, {}, { manual: ['q1', 'q1', 'q2', 'q3', 'q4'] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toBe('ERR_MANUAL_DUPLICATE')
  })

  it('lets a hand-picked section sit alongside drawn ones', () => {
    // Section A picked by hand; section B drawn. The draw must treat A's picks
    // as already used, so mixing does not undo the overlap avoidance.
    const manual = ['q1', 'q2', 'q3', 'q4', 'q5']
    const a = draw(pool18, 5, {}, { manual })
    expect(a.ok).toBe(true)
    if (!a.ok) return

    const usage = new Map(a.questionIds.map((id) => [id, 1] as const))
    const b = drawQuestionsForSection({
      pool: pool18,
      questionCount: 5,
      usageByQuestion: usage,
      random: seeded(3),
    })
    expect(b.ok).toBe(true)
    if (!b.ok) return
    expect(b.questionIds.some((id) => manual.includes(id))).toBe(false)
  })
})

describe('telling the instructor whether the pool is big enough', () => {
  it('reports how many sections get a fresh paper', () => {
    expect(sectionsBeforeReuse(18, 5)).toBe(3)
    expect(sectionsBeforeReuse(20, 5)).toBe(4)
    expect(sectionsBeforeReuse(50, 5)).toBe(10)
  })

  it('copes with a nonsense count rather than dividing by zero', () => {
    expect(sectionsBeforeReuse(18, 0)).toBe(0)
  })
})

describe('matching the length of each section\'s paper', () => {
  // Twenty questions: ten quick ones (20 s) and ten slow ones (120 s), so a
  // careless draw of four could run anywhere from 80 s to 480 s.
  const mixed = Array.from({ length: 20 }, (_, i) => `q${i + 1}`)
  const timeOf = new Map(mixed.map((id, i) => [id, i < 10 ? 20_000 : 120_000] as const))
  const lengthOf = (ids: readonly string[]) => ids.reduce((sum, id) => sum + timeOf.get(id)!, 0)

  /** The whole quiz, sections drawn in turn, usage and lengths accumulating. */
  function runTimed(pool: readonly string[], questionCount: number, sections: number, seed = 200) {
    const usage = new Map<string, number>()
    const papers: string[][] = []
    for (let s = 0; s < sections; s++) {
      const result = drawQuestionsForSection({
        pool,
        questionCount,
        usageByQuestion: usage,
        random: seeded(seed + s),
        timeLimitMsByQuestion: timeOf,
        otherPapers: papers.map((p) => ({ lengthMs: lengthOf(p), questionCount: p.length })),
      })
      if (!result.ok) throw new Error(result.error)
      papers.push(result.questionIds)
      for (const id of result.questionIds) usage.set(id, (usage.get(id) ?? 0) + 1)
    }
    return { papers, usage }
  }

  it('aims the first section at the pool\'s average question, times the count', () => {
    // Average 70 s, four questions: 280 s, within 14 s.
    for (let seed = 1; seed <= 25; seed++) {
      const result = drawQuestionsForSection({
        pool: mixed,
        questionCount: 4,
        usageByQuestion: new Map(),
        random: seeded(seed),
        timeLimitMsByQuestion: timeOf,
      })
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.targetLengthMs).toBe(280_000)
      expect(Math.abs(result.lengthMs! - 280_000)).toBeLessThanOrEqual(lengthTolerance(280_000))
      expect(result.lengthMs).toBe(lengthOf(result.questionIds))
    }
  })

  it('gives every section a paper of about the same length', () => {
    // Four sections of four from twenty: all fresh, and all within tolerance of
    // each other's length.
    for (let seed = 1; seed <= 10; seed++) {
      const { papers } = runTimed(mixed, 4, 4, seed * 31)
      const lengths = papers.map(lengthOf)
      expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThanOrEqual(2 * lengthTolerance(280_000))
      expect(new Set(papers.flat()).size).toBe(16) // still no repeats across sections
    }
  })

  it('still leaves the choice to chance among papers of the right length', () => {
    const firstPapers = new Set(
      Array.from({ length: 10 }, (_, seed) => {
        const result = drawQuestionsForSection({
          pool: mixed,
          questionCount: 4,
          usageByQuestion: new Map(),
          random: seeded(seed + 1),
          timeLimitMsByQuestion: timeOf,
        })
        return result.ok ? [...result.questionIds].sort().join(',') : ''
      }),
    )
    expect(firstPapers.size).toBeGreaterThan(5)
  })

  it('never trades freshness for length', () => {
    // Every slow question has been out once; only quick ones are fresh. A paper
    // of four fresh quick questions is far short of the target, and that is the
    // paper this section gets: no reused slow question is swapped in.
    const usage = new Map(mixed.slice(10).map((id) => [id, 1] as const))
    const result = drawQuestionsForSection({
      pool: mixed,
      questionCount: 4,
      usageByQuestion: usage,
      random: seeded(5),
      timeLimitMsByQuestion: timeOf,
      otherPapers: [{ lengthMs: 480_000, questionCount: 4 }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.reusedCount).toBe(0)
    expect(result.lengthMs).toBe(80_000)
  })

  it('keeps the same reuse when the pool runs dry, only choosing among equally used questions', () => {
    // Six sections of four from twenty forces reuse in the last two; balancing
    // must not raise any question above the least-used tier.
    const { usage } = runTimed(mixed, 4, 6)
    const counts = mixed.map((id) => usage.get(id) ?? 0)
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
  })

  it('matches papers per question, so a changed count does not chase the old length', () => {
    // Another section sat five questions in 350 s: 70 s each. This one sits
    // four, so it aims at 280 s, not 350 s.
    expect(
      targetPaperLength({
        questionCount: 4,
        poolTimesMs: [20_000, 120_000],
        otherPapers: [{ lengthMs: 350_000, questionCount: 5 }],
      }),
    ).toBe(280_000)
  })

  it('leaves a hand-picked section exactly as chosen, and reports its length', () => {
    const manual = ['q11', 'q12', 'q13', 'q14'] // four slow ones: 480 s
    const result = drawQuestionsForSection({
      pool: mixed,
      questionCount: 4,
      usageByQuestion: new Map(),
      random: seeded(9),
      manual,
      timeLimitMsByQuestion: timeOf,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect([...result.questionIds].sort()).toEqual([...manual].sort())
    expect(result.lengthMs).toBe(480_000)
  })
})
