/**
 * Acceptance tests 13, 21, 29 and 30, plus the §3.4.3 CSV acceptance criterion:
 * "a 300-row CSV with 5 malformed IDs inserts 295 and surfaces the 5 by row
 * number. Zero silent drops."
 */

import { describe, expect, it } from 'vitest'
import { buildRosterPreview, deriveEmail, toPublicDisplayName } from '@core/roster.ts'
import { nameSimilarity, serialSimilarity, suggestMatches } from '@core/nameMatch.ts'
import { shuffleOptionsForStudent } from '@core/shuffle.ts'
import { validateBankForPublish } from '@core/validation.ts'
import { generateJoinCode, isValidJoinCode, uuidv7 } from '@core/ids.ts'
import type { QuestionDraft } from '@core/types.ts'

const DOMAIN = 'goa.bits-pilani.ac.in'

describe('deriveEmail (§3.4.1, test 21)', () => {
  it('derives the confirmed higher-degree pattern', () => {
    expect(deriveEmail('2023H1230987G', DOMAIN)).toEqual({
      ok: true,
      email: 'h20230987@goa.bits-pilani.ac.in',
      category: 'H',
    })
  })

  it('rejects an ID matching no allow-listed pattern rather than guessing', () => {
    // A near-miss is a rejection: guessing would bind a graded identity to the
    // wrong person.
    expect(deriveEmail('2023H123098G', DOMAIN)).toMatchObject({ reason: 'NO_PATTERN_MATCH' })
    expect(deriveEmail('20X3H1230987G', DOMAIN)).toMatchObject({ reason: 'NO_PATTERN_MATCH' })
    expect(deriveEmail('', DOMAIN)).toMatchObject({ reason: 'EMPTY' })
  })

  it('derives the confirmed first-degree pattern', () => {
    expect(deriveEmail('2023A7PS0987G', DOMAIN)).toEqual({
      ok: true,
      email: 'f20230987@goa.bits-pilani.ac.in',
      category: 'A',
    })
  })

  it('accepts a lowercase ID and normalises it', () => {
    expect(deriveEmail('2023a7ps0987g', DOMAIN)).toMatchObject({
      email: 'f20230987@goa.bits-pilani.ac.in',
    })
  })

  it('derives dual degree, which carries two degree codes, to the first-degree prefix', () => {
    expect(deriveEmail('2023B3A79876G', DOMAIN)).toEqual({
      ok: true,
      email: 'f20239876@goa.bits-pilani.ac.in',
      category: 'B',
    })
  })

  it('keeps the three confirmed patterns from colliding with each other', () => {
    // Same year and serial across all three categories must produce three
    // different prefixes, never one bleeding into another.
    expect(deriveEmail('2023H1239876G', DOMAIN)).toMatchObject({
      email: 'h20239876@goa.bits-pilani.ac.in',
    })
    expect(deriveEmail('2023A7PS9876G', DOMAIN)).toMatchObject({
      email: 'f20239876@goa.bits-pilani.ac.in',
    })
    expect(deriveEmail('2023B3A79876G', DOMAIN)).toMatchObject({
      email: 'f20239876@goa.bits-pilani.ac.in',
    })
  })

  it('still rejects a PhD ID rather than guessing its prefix ([OPEN-1])', () => {
    // A wrong pattern would derive a plausible email for the wrong person, so
    // these reject and the instructor supplies the email column.
    expect(deriveEmail('2023P1239876G', DOMAIN)).toMatchObject({ reason: 'NO_PATTERN_MATCH' })
  })
})

describe('buildRosterPreview (§3.4.1)', () => {
  it('lets the email column override derivation', () => {
    const preview = buildRosterPreview(
      [{ rowNumber: 1, name: 'Asha Kumar', bitsId: '2023H1230987G', email: 'custom@' + DOMAIN }],
      DOMAIN,
    )
    expect(preview.rows[0]).toMatchObject({ status: 'overridden', email: 'custom@' + DOMAIN })
  })

  it('rejects an override outside the campus domain', () => {
    const preview = buildRosterPreview(
      [{ rowNumber: 1, name: 'Asha Kumar', bitsId: '2023H1230987G', email: 'asha@gmail.com' }],
      DOMAIN,
    )
    expect(preview.rows[0]!.status).toBe('unparseable')
  })

  it('flags a duplicate email inside one file instead of silently upserting', () => {
    const preview = buildRosterPreview(
      [
        { rowNumber: 1, name: 'Asha Kumar', bitsId: '2023H1230987G' },
        { rowNumber: 2, name: 'Asha K', bitsId: '2023H9990987G' },
      ],
      DOMAIN,
    )
    expect(preview.rows[1]).toMatchObject({ status: 'duplicate', rowNumber: 2 })
    expect(preview.insertable).toBe(1)
  })

  it('inserts 295 of 300 and surfaces the 5 by row number, with zero silent drops', () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({
      rowNumber: i + 1,
      name: `Student ${i + 1}`,
      // Rows 7, 42, 108, 201 and 299 are malformed.
      bitsId: [7, 42, 108, 201, 299].includes(i + 1)
        ? 'NOT-AN-ID'
        : `2023H123${String(i + 1).padStart(4, '0')}G`,
    }))

    const preview = buildRosterPreview(rows, DOMAIN)

    expect(preview.rows).toHaveLength(300) // every input row is accounted for
    expect(preview.insertable).toBe(295)
    expect(preview.rejected).toBe(5)
    expect(
      preview.rows.filter((r) => r.status === 'unparseable').map((r) => r.rowNumber),
    ).toEqual([7, 42, 108, 201, 299])
  })
})

describe('toPublicDisplayName', () => {
  it('uses the full roster name, not first name plus initial', () => {
    expect(toPublicDisplayName('Aditya Bhansali')).toBe('Aditya Bhansali')
    expect(toPublicDisplayName('Aditya Kumar Bhansali')).toBe('Aditya Kumar Bhansali')
    expect(toPublicDisplayName('Madonna')).toBe('Madonna')
  })

  /**
   * Why §8.4's "first name + last initial" was abandoned. Both of these are
   * ordinary names here, and the abbreviation destroys them.
   */
  it('keeps names the abbreviation would have made useless', () => {
    // Initials-as-given-names abbreviated to "J K." — identifies nobody.
    expect(toPublicDisplayName('J K Sahoo')).toBe('J K Sahoo')

    // Distinct students the abbreviation would have collapsed to one label.
    const collided = ['Aarav Sharma', 'Aarav Singh', 'Aarav Sahoo'].map(toPublicDisplayName)
    expect(new Set(collided).size).toBe(3)
  })

  it('normalises whitespace so a messy CSV does not reach the projector', () => {
    expect(toPublicDisplayName('  Aditya   Bhansali  ')).toBe('Aditya Bhansali')
    expect(toPublicDisplayName('')).toBe('')
    expect(toPublicDisplayName('   ')).toBe('')
  })
})

describe('name matching is a suggestion aid only (§3.4.2, test 13)', () => {
  it('scores an exact name match at 1 but produces no authorisation of any kind', () => {
    // The only thing this module can return is a ranked list. There is no code
    // path from a score to access — approval writes roster.email, and only a
    // human can trigger it.
    expect(nameSimilarity('Asha Kumar', 'asha  kumar')).toBe(1)
    const suggestions = suggestMatches('Asha Kumar', 'h20230987@' + DOMAIN, null, [
      {
        rosterId: 'r1',
        studentName: 'Asha Kumar',
        bitsId: '2023H1230987G',
        sectionName: 'A',
        email: null,
      },
    ])
    expect(suggestions[0]!.rosterId).toBe('r1')
    expect(Object.keys(suggestions[0]!)).not.toContain('approved')
  })

  it('handles a middle name the way a human would', () => {
    expect(nameSimilarity('Aditya Kumar Bhansali', 'Aditya Bhansali')).toBeGreaterThan(0.6)
  })

  it('weighs an exact serial match above a name match, since names are editable', () => {
    const suggestions = suggestMatches(
      'Totally Different Name',
      'h20230987@' + DOMAIN,
      null,
      [
        {
          rosterId: 'sameSerial',
          studentName: 'Asha Kumar',
          bitsId: '2023H1230987G',
          sectionName: 'A',
          email: null,
        },
        {
          rosterId: 'sameName',
          studentName: 'Totally Different Name',
          bitsId: '2019H1235555G',
          sectionName: 'A',
          email: null,
        },
      ],
    )
    expect(suggestions[0]!.rosterId).toBe('sameSerial')
  })

  it('scores serial similarity from the email when no BITS ID was submitted', () => {
    expect(serialSimilarity('h20230987@' + DOMAIN, '2023H1230987G')).toBe(1)
    expect(serialSimilarity('h20230987@' + DOMAIN, '2019H1230987G')).toBe(0.85)
    expect(serialSimilarity('h20230987@' + DOMAIN, null)).toBe(0)
  })
})

describe('shuffleOptionsForStudent (§5.2, test 29)', () => {
  const options = ['a', 'b', 'c', 'd']

  it('gives one student an identical order across three reloads', () => {
    const first = shuffleOptionsForStudent(options, 'student-1', 'question-1')
    const second = shuffleOptionsForStudent(options, 'student-1', 'question-1')
    const third = shuffleOptionsForStudent(options, 'student-1', 'question-1')
    expect(second).toEqual(first)
    expect(third).toEqual(first)
  })

  it('gives two students different orders', () => {
    // Over a handful of question ids at least one order must differ, or the
    // per-student shuffle is not doing its job.
    const differs = Array.from({ length: 8 }, (_, i) => {
      const a = shuffleOptionsForStudent(options, 'student-1', `q${i}`)
      const b = shuffleOptionsForStudent(options, 'student-2', `q${i}`)
      return JSON.stringify(a) !== JSON.stringify(b)
    })
    expect(differs.some(Boolean)).toBe(true)
  })

  it('is a permutation, never a filter', () => {
    expect([...shuffleOptionsForStudent(options, 's', 'q')].sort()).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('validateBankForPublish (§9.2, test 30)', () => {
  function question(overrides: Partial<QuestionDraft> = {}): QuestionDraft {
    return {
      questionId: 'q1',
      orderIndex: 0,
      textMd: 'Evaluate $\\int_0^1 x^2\\,dx$',
      options: [
        { optionId: 'o1', orderIndex: 0, textMd: '$1/3$', isCorrect: true },
        { optionId: 'o2', orderIndex: 1, textMd: '$1/2$', isCorrect: false },
      ],
      timeLimitMs: 30_000,
      explanationMd: null,
      ...overrides,
    }
  }

  it('publishes a well-formed bank', () => {
    expect(validateBankForPublish([question()]).publishable).toBe(true)
  })

  it('rejects zero correct options', () => {
    const q = question({
      options: [
        { optionId: 'o1', orderIndex: 0, textMd: 'a', isCorrect: false },
        { optionId: 'o2', orderIndex: 1, textMd: 'b', isCorrect: false },
      ],
    })
    expect(validateBankForPublish([q]).issues.map((i) => i.code)).toContain(
      'ERR_NOT_EXACTLY_ONE_CORRECT',
    )
  })

  it('rejects two correct options', () => {
    const q = question({
      options: [
        { optionId: 'o1', orderIndex: 0, textMd: 'a', isCorrect: true },
        { optionId: 'o2', orderIndex: 1, textMd: 'b', isCorrect: true },
      ],
    })
    expect(validateBankForPublish([q]).issues.map((i) => i.code)).toContain(
      'ERR_NOT_EXACTLY_ONE_CORRECT',
    )
  })

  it('rejects fewer than two options and empty text', () => {
    const codes = validateBankForPublish([
      question({
        textMd: '   ',
        options: [{ optionId: 'o1', orderIndex: 0, textMd: 'a', isCorrect: true }],
      }),
    ]).issues.map((i) => i.code)

    expect(codes).toContain('ERR_EMPTY_QUESTION_TEXT')
    expect(codes).toContain('ERR_TOO_FEW_OPTIONS')
  })

  it('rejects a time outside 5 to 300 seconds, or not in whole seconds', () => {
    // Each question's time is set by its author, so the gate checks it.
    for (const timeLimitMs of [4_000, 301_000, 30_500, Number.NaN]) {
      expect(validateBankForPublish([question({ timeLimitMs })]).issues.map((i) => i.code)).toContain(
        'ERR_BAD_TIME_LIMIT',
      )
    }
    expect(validateBankForPublish([question({ timeLimitMs: 5_000 })]).publishable).toBe(true)
    expect(validateBankForPublish([question({ timeLimitMs: 300_000 })]).publishable).toBe(true)
  })

  it('reports the question by its 1-based position, so an author can find it', () => {
    const bad = question({ questionId: 'q2', orderIndex: 1, textMd: '' })
    const issues = validateBankForPublish([question(), bad]).issues
    expect(issues.find((i) => i.code === 'ERR_EMPTY_QUESTION_TEXT')!.questionNumber).toBe(2)
  })

  it('rejects an empty bank', () => {
    expect(validateBankForPublish([]).issues.map((i) => i.code)).toContain('ERR_EMPTY_BANK')
  })
})

describe('ids (§2.4)', () => {
  it('generates version-7 UUIDs that sort by creation time', () => {
    const early = uuidv7(1_700_000_000_000)
    const late = uuidv7(1_800_000_000_000)
    expect(early[14]).toBe('7')
    expect(early < late).toBe(true)
    expect(early).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('generates join codes free of confusable characters', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateJoinCode()
      expect(code).toHaveLength(6)
      expect(isValidJoinCode(code)).toBe(true)
      expect(code).not.toMatch(/[O0I1S5B8Z2]/)
    }
  })
})
