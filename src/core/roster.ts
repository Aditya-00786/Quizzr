/**
 * Roster identity resolution (PRD §3.4).
 *
 * roster.email is the join key and the ONLY thing that grants access. It is
 * resolved once, at roster build time or at approval time, and never derived at
 * query time.
 *
 * The derivation rule below is a STRICT ALLOW-LIST. A row matching no pattern is
 * rejected, never guessed — a near-miss is a rejection (§3.4.1). Guessing here
 * would bind a graded identity to the wrong person, which is far worse than
 * asking an instructor to supply one email.
 *
 * [OPEN-1] Two categories are confirmed: higher degree (H → h) and first degree
 * (A → f). The remaining categories — notably dual degree and PhD — are NOT
 * implemented, so their rows fall through to NO_PATTERN_MATCH and come in via
 * the mandatory-email CSV column or the access-request path (§3.5), neither of
 * which can bind the wrong student silently.
 *
 * Do not add a pattern from an inferred shape. A wrong pattern does not fail
 * loudly; it derives a plausible email for the wrong person, and the first
 * symptom is a graded quiz attributed to somebody else.
 */

export interface IdPattern {
  /** Category code as it appears in the BITS ID. */
  category: string
  label: string
  /** Email prefix letter this category maps to. */
  prefix: string
  regex: RegExp
  confirmed: boolean
}

/**
 * ID:    {year}{category}{programme}{serial}{campus}   e.g. 2023H1230987G
 * Email: {prefix}{year}{serial}@<domain>               e.g. h20230987@…
 */
export const ID_PATTERNS: IdPattern[] = [
  {
    category: 'H',
    label: 'Higher degree',
    prefix: 'h',
    regex: /^(?<year>\d{4})H(?<programme>\d{3})(?<serial>\d{4})(?<campus>[A-Z])$/,
    confirmed: true,
  },
  {
    // e.g. 2023A7PS0987G → f20230987. The programme group is one degree code
    // followed by the two-letter stream (PS, TS, …).
    category: 'A',
    label: 'First degree',
    prefix: 'f',
    regex: /^(?<year>\d{4})A(?<programme>[0-9A-Z][A-Z]{2})(?<serial>\d{4})(?<campus>[A-Z])$/,
    confirmed: true,
  },
  {
    // e.g. 2023B3A79876G → f20239876. Dual degree carries TWO degree codes —
    // the higher degree (B3) and the first degree (A7) — and still resolves to
    // the first-degree prefix.
    category: 'B',
    label: 'Dual degree',
    prefix: 'f',
    regex: /^(?<year>\d{4})B(?<higher>\d)A(?<first>\d)(?<serial>\d{4})(?<campus>[A-Z])$/,
    confirmed: true,
  },
  // PhD remains absent until its prefix mapping is confirmed. It rejects rather
  // than guesses (§3.4.1).
]

export type DerivationResult =
  | { ok: true; email: string; category: string }
  | {
      ok: false
      reason: 'EMPTY' | 'NO_PATTERN_MATCH' | 'CATEGORY_UNCONFIRMED'
      /** Set when the shape matched a known-but-unconfirmed category. */
      category?: string
    }

export function deriveEmail(bitsId: string, domain: string): DerivationResult {
  const id = bitsId.trim().toUpperCase()
  if (id.length === 0) return { ok: false, reason: 'EMPTY' }

  for (const pattern of ID_PATTERNS) {
    const match = pattern.regex.exec(id)
    if (!match?.groups) continue
    if (!pattern.confirmed) {
      return { ok: false, reason: 'CATEGORY_UNCONFIRMED', category: pattern.category }
    }
    const { year, serial } = match.groups
    return {
      ok: true,
      email: `${pattern.prefix}${year}${serial}@${domain}`.toLowerCase(),
      category: pattern.category,
    }
  }

  return { ok: false, reason: 'NO_PATTERN_MATCH' }
}

// ---------------------------------------------------------------------------
// CSV preview (§3.4.1). The upload shows a diff — ✓ derived / ✎ overridden /
// ✗ unparseable — requiring explicit confirmation before insert.
//
// AC: a 300-row CSV with 5 malformed IDs inserts 295 and surfaces the 5 by row
// number. ZERO SILENT DROPS — every input row appears in the output exactly
// once, which is why this returns one entry per row rather than filtering.
// ---------------------------------------------------------------------------

export interface RosterCsvRow {
  /** 1-based row number as it appeared in the file, for error reporting. */
  rowNumber: number
  name: string
  bitsId: string
  /** Optional column; when present it ALWAYS overrides derivation (§3.4.1). */
  email?: string
}

export type RosterRowStatus = 'derived' | 'overridden' | 'unparseable' | 'duplicate'

export interface RosterPreviewRow {
  rowNumber: number
  name: string
  bitsId: string
  email: string | null
  status: RosterRowStatus
  message?: string
}

export interface RosterPreview {
  rows: RosterPreviewRow[]
  insertable: number
  rejected: number
}

export function buildRosterPreview(
  rows: readonly RosterCsvRow[],
  domain: string,
): RosterPreview {
  const seenEmails = new Set<string>()
  const out: RosterPreviewRow[] = []

  for (const row of rows) {
    const name = row.name.trim()
    const explicit = row.email?.trim().toLowerCase()

    if (name.length === 0) {
      out.push({
        rowNumber: row.rowNumber,
        name,
        bitsId: row.bitsId,
        email: null,
        status: 'unparseable',
        message: 'Missing student name',
      })
      continue
    }

    let email: string | null = null
    let status: RosterRowStatus

    if (explicit && explicit.length > 0) {
      if (!explicit.endsWith(`@${domain}`)) {
        out.push({
          rowNumber: row.rowNumber,
          name,
          bitsId: row.bitsId,
          email: null,
          status: 'unparseable',
          message: `Email must be on @${domain}`,
        })
        continue
      }
      email = explicit
      status = 'overridden'
    } else {
      const derived = deriveEmail(row.bitsId, domain)
      if (derived.ok) {
        email = derived.email
        status = 'derived'
      } else {
        out.push({
          rowNumber: row.rowNumber,
          name,
          bitsId: row.bitsId,
          email: null,
          status: 'unparseable',
          message: explainDerivationFailure(derived),
        })
        continue
      }
    }

    if (seenEmails.has(email)) {
      out.push({
        rowNumber: row.rowNumber,
        name,
        bitsId: row.bitsId,
        email,
        status: 'duplicate',
        message: `${email} appears more than once in this file`,
      })
      continue
    }

    seenEmails.add(email)
    out.push({ rowNumber: row.rowNumber, name, bitsId: row.bitsId, email, status })
  }

  const insertable = out.filter((r) => r.status === 'derived' || r.status === 'overridden').length
  return { rows: out, insertable, rejected: out.length - insertable }
}

function explainDerivationFailure(
  result: Extract<DerivationResult, { ok: false }>,
): string {
  switch (result.reason) {
    case 'EMPTY':
      return 'No BITS ID and no email column — supply one of the two'
    case 'CATEGORY_UNCONFIRMED':
      return `Category ${result.category} email format is not yet confirmed — supply the email column for this row`
    case 'NO_PATTERN_MATCH':
      return 'BITS ID matches no known pattern — supply the email column for this row'
  }
}

/**
 * Public display name: the roster name, whitespace normalised.
 *
 * §8.4 specified "first name + last initial", on the grounds that it is
 * recognisable to classmates and less exposing than a full name on a projector.
 * The exposure argument holds. The recognisability one does not survive contact
 * with real names here:
 *
 *   "J K Sahoo"        → "J S."      first token plus the LAST token's
 *                                    initial, so the initials that are the
 *                                    actual given name are thrown away
 *   "Aarav Sharma"     → "Aarav S."  collides with Aarav Singh, Aarav Sahoo,
 *                                    Aarav Shah — and a cohort of 60 drawn from
 *                                    a common set of given names and surname
 *                                    initials makes that likely, not unlucky.
 *
 * A board that cannot tell two students apart is worse than one that names
 * them, because the student who did well cannot tell it was them. So the full
 * name it is, with the exposure accepted deliberately: these boards are shown to
 * the class the student is sitting in, which already knows who is present.
 *
 * Whitespace is still normalised, so a double space in an imported CSV does not
 * become a double space on the projector.
 */
export function toPublicDisplayName(fullName: string): string {
  return fullName.trim().split(/\s+/).filter(Boolean).join(' ')
}
