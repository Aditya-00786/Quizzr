/**
 * CSV serialisation (PRD §9.6).
 *
 * Quoting is the part worth testing: a student name containing a comma that
 * shifts every subsequent column corrupts a gradebook import silently, and the
 * person who notices is the student whose mark is wrong.
 */

import { describe, expect, it } from 'vitest'
import {
  buildCourseCsv,
  buildSessionCsv,
  csvCell,
  exportFilename,
  toCsv,
} from '@core/csv.ts'

describe('csvCell', () => {
  it('leaves plain values alone', () => {
    expect(csvCell('Asha Kumar')).toBe('Asha Kumar')
    expect(csvCell(42)).toBe('42')
    expect(csvCell(0)).toBe('0')
  })

  it('renders null and undefined as empty, not as the word null', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
  })

  it('quotes a value containing a comma', () => {
    // The case that silently shifts every later column.
    expect(csvCell('Kumar, Asha')).toBe('"Kumar, Asha"')
  })

  it('doubles embedded quotes', () => {
    expect(csvCell('Asha "Ash" Kumar')).toBe('"Asha ""Ash"" Kumar"')
  })

  it('quotes a value containing a newline', () => {
    expect(csvCell('line one\nline two')).toBe('"line one\nline two"')
  })
})

describe('toCsv', () => {
  it('uses CRLF line endings and a trailing newline', () => {
    const csv = toCsv(['a', 'b'], [[1, 2], [3, 4]])
    expect(csv).toBe('a,b\r\n1,2\r\n3,4\r\n')
  })
})

describe('exportFilename (§9.6)', () => {
  it('builds the specified shape', () => {
    expect(exportFilename(['CS F214', 'Quiz 3', 'L1'], '2026-08-21T09:00:00.000Z')).toBe(
      'CS-F214_Quiz-3_L1_2026-08-21.csv',
    )
  })

  it('strips characters that break a download', () => {
    // A quiz title is free text and will contain slashes and colons.
    expect(exportFilename(['CS F214', 'Week 3: sets/logic'], '2026-08-21T00:00:00.000Z')).toBe(
      'CS-F214_Week-3-setslogic_2026-08-21.csv',
    )
  })

  it('builds the standings filename', () => {
    expect(exportFilename(['CS F214', 'standings'], '2026-12-01T00:00:00.000Z')).toBe(
      'CS-F214_standings_2026-12-01.csv',
    )
  })
})

describe('buildSessionCsv (§9.6)', () => {
  const questions = [
    { orderIndex: 0, voided: false, delivered: true },
    { orderIndex: 1, voided: true, delivered: true },
    { orderIndex: 2, voided: false, delivered: false },
  ]

  const row = {
    studentName: 'Asha Kumar',
    bitsId: '2023H1230001G',
    email: 'h20230001@goa.bits-pilani.ac.in',
    section: 'L1',
    correctCount: 1,
    attemptedCount: 2,
    accuracyPct: 50,
    sessionMarks: 5,
    totalPoints: 900,
    totalTimeMs: 4200,
    sessionRank: 1,
    perQuestion: [
      { result: 'correct' as const, points: 900, elapsedMs: 4200 },
      { result: 'voided' as const, points: null, elapsedMs: null },
      { result: 'unanswered' as const, points: null, elapsedMs: null },
    ],
  }

  it('marks voided questions in the header', () => {
    // §9.6 requires it in the HEADER, not only in the cells: a reader who
    // filters or pivots the sheet must not be able to lose the fact.
    const header = buildSessionCsv(questions, [row]).split('\r\n')[0]!
    expect(header).toContain('q2_result_VOIDED')
    expect(header).toContain('q2_points_VOIDED')
    expect(header).toContain('q1_result')
    expect(header).not.toContain('q1_result_VOIDED')
  })

  it('marks a question that was never delivered', () => {
    const header = buildSessionCsv(questions, [row]).split('\r\n')[0]!
    expect(header).toContain('q3_result_NOT_DELIVERED')
  })

  it('emits the §9.6 column order', () => {
    const header = buildSessionCsv(questions, [row]).split('\r\n')[0]!
    expect(header.startsWith(
      'student_name,bits_id,email,section,correct_count,attempted_count,accuracy_pct,session_marks,total_points,total_time_ms,session_rank',
    )).toBe(true)
  })

  it('writes three cells per question in order', () => {
    const line = buildSessionCsv(questions, [row]).split('\r\n')[1]!
    expect(line).toBe(
      'Asha Kumar,2023H1230001G,h20230001@goa.bits-pilani.ac.in,L1,1,2,50,5,900,4200,1,,correct,900,4200,voided,,,unanswered,,',
    )
  })

  it('leaves a suspended student\'s scores empty, says why, and still lists their answers', () => {
    const suspended = { ...row, correctCount: 0, sessionRank: null, suspended: 'left too often' }
    const line = buildSessionCsv(questions, [suspended]).split('\r\n')[1]!
    expect(line).toBe(
      'Asha Kumar,2023H1230001G,h20230001@goa.bits-pilani.ac.in,L1,,2,,,,,,left too often,correct,900,4200,voided,,,unanswered,,',
    )
  })
})

describe('buildCourseCsv (§9.6)', () => {
  const row = {
    studentName: 'Asha Kumar',
    bitsId: '2023H1230001G',
    email: 'h20230001@goa.bits-pilani.ac.in',
    section: 'L1',
    quizzesEligible: 5,
    quizzesAttended: 4,
    quizzesDropped: 1,
    cumCorrect: 31,
    cumPoints: 24010,
    meanRank: 2.3333333,
    standing: 2,
    accuracyOnlyRank: 1,
    aboveCutoff: true,
  }

  it('emits the §9.6 column order', () => {
    const header = buildCourseCsv([row]).split('\r\n')[0]!
    expect(header).toBe(
      'student_name,bits_id,email,section,quizzes_eligible,quizzes_attended,quizzes_dropped,cum_correct,cum_points,mean_rank,standing,accuracy_only_rank,above_cutoff',
    )
  })

  it('rounds mean rank for the sheet and renders the cutoff as yes/no', () => {
    const line = buildCourseCsv([row]).split('\r\n')[1]!
    expect(line).toContain(',2.333,')
    expect(line.endsWith(',yes')).toBe(true)
  })

  it('leaves above_cutoff blank when no cutoff is configured', () => {
    const line = buildCourseCsv([{ ...row, aboveCutoff: null }]).split('\r\n')[1]!
    expect(line.endsWith(',')).toBe(true)
  })
})
