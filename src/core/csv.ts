/**
 * CSV serialisation (PRD §9.6).
 *
 * In core/ because it is pure string work with an exact specified shape, and
 * because getting quoting wrong silently corrupts a gradebook import — a
 * student's name containing a comma must not shift every subsequent column.
 *
 * The column orders below are transcribed from §9.6 and should not be
 * rearranged casually: `[OPEN-6]` asks whether the institute's gradebook needs a
 * specific format, and a stable order is what makes that answerable later.
 */

/** RFC 4180 quoting: quote when needed, double any embedded quote. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const text = String(value)
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export function toCsv(header: readonly string[], rows: readonly unknown[][]): string {
  const lines = [header.map(csvCell).join(',')]
  for (const row of rows) lines.push(row.map(csvCell).join(','))
  // A trailing newline, so appending files or piping to other tools behaves.
  return `${lines.join('\r\n')}\r\n`
}

/**
 * §9.6 filenames:
 *   {course_code}_{yyyy-mm-dd}_{quiz_title}_{section}.csv
 *   {course_code}_standings_{yyyy-mm-dd}.csv
 *
 * Sanitised because a quiz title is free text and will contain slashes,
 * colons and spaces that break downloads on at least one platform.
 */
export function exportFilename(parts: readonly string[], isoDate: string): string {
  const date = isoDate.slice(0, 10)
  const safe = parts
    .map((p) =>
      p
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, '-'),
    )
    .filter((p) => p.length > 0)
  return `${safe.join('_')}_${date}.csv`.replace(/_+/g, '_')
}

// ---------------------------------------------------------------------------
// Session CSV (§9.6)
// ---------------------------------------------------------------------------

export interface SessionExportQuestion {
  orderIndex: number
  voided: boolean
  delivered: boolean
}

export interface SessionExportRow {
  studentName: string
  bitsId: string | null
  email: string
  section: string
  correctCount: number
  attemptedCount: number
  accuracyPct: number | null
  sessionMarks: number | null
  totalPoints: number
  totalTimeMs: number
  sessionRank: number | null
  /**
   * Suspended for leaving the quiz, and why ('away too long', 'left too
   * often'): the quiz does not count for them, so their score columns are left
   * empty rather than reading as a zero. Their answers are still listed.
   */
  suspended?: string | null
  /** One entry per question, in order. */
  perQuestion: Array<{
    result: 'correct' | 'incorrect' | 'unanswered' | 'voided'
    points: number | null
    elapsedMs: number | null
  }>
}

export function buildSessionCsv(
  questions: readonly SessionExportQuestion[],
  rows: readonly SessionExportRow[],
): string {
  const header = [
    'student_name',
    'bits_id',
    'email',
    'section',
    'correct_count',
    'attempted_count',
    'accuracy_pct',
    'session_marks',
    'total_points',
    'total_time_ms',
    'session_rank',
    'suspended',
  ]

  // §9.6: "with voided questions marked in the header". Marking it in the header
  // rather than only in the cells means a reader who filters or pivots the sheet
  // cannot lose the fact.
  for (const q of questions) {
    const suffix = q.voided ? '_VOIDED' : q.delivered ? '' : '_NOT_DELIVERED'
    const n = q.orderIndex + 1
    header.push(`q${n}_result${suffix}`, `q${n}_points${suffix}`, `q${n}_ms${suffix}`)
  }

  const body = rows.map((r) => {
    const scored = !r.suspended
    const cells: unknown[] = [
      r.studentName,
      r.bitsId,
      r.email,
      r.section,
      scored ? r.correctCount : null,
      r.attemptedCount,
      scored ? r.accuracyPct : null,
      scored ? r.sessionMarks : null,
      scored ? r.totalPoints : null,
      scored ? r.totalTimeMs : null,
      scored ? r.sessionRank : null,
      r.suspended ?? null,
    ]
    for (const q of r.perQuestion) {
      cells.push(q.result, q.points, q.elapsedMs)
    }
    return cells
  })

  return toCsv(header, body)
}

// ---------------------------------------------------------------------------
// Course CSV (§9.6)
// ---------------------------------------------------------------------------

export interface CourseExportRow {
  studentName: string
  bitsId: string | null
  email: string
  section: string
  quizzesEligible: number
  quizzesAttended: number
  quizzesDropped: number
  cumCorrect: number
  cumPoints: number
  meanRank: number | null
  standing: number
  accuracyOnlyRank: number
  aboveCutoff: boolean | null
}

export function buildCourseCsv(rows: readonly CourseExportRow[]): string {
  const header = [
    'student_name',
    'bits_id',
    'email',
    'section',
    'quizzes_eligible',
    'quizzes_attended',
    'quizzes_dropped',
    'cum_correct',
    'cum_points',
    'mean_rank',
    'standing',
    'accuracy_only_rank',
    'above_cutoff',
  ]

  const body = rows.map((r) => [
    r.studentName,
    r.bitsId,
    r.email,
    r.section,
    r.quizzesEligible,
    r.quizzesAttended,
    r.quizzesDropped,
    r.cumCorrect,
    r.cumPoints,
    // Rounded for the sheet; the stored value keeps full precision.
    r.meanRank === null ? null : Math.round(r.meanRank * 1000) / 1000,
    r.standing,
    r.accuracyOnlyRank,
    r.aboveCutoff === null ? '' : r.aboveCutoff ? 'yes' : 'no',
  ])

  return toCsv(header, body)
}
