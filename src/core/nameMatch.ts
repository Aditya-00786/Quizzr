/**
 * Name similarity for access-request triage (PRD §3.4.2).
 *
 * READ THIS BEFORE USING ANY FUNCTION HERE. A name match NEVER grants access.
 * Google display names are user-editable and not unique, so if a name match
 * admitted anyone, a student outside the roster could set their display name to
 * match a rostered classmate and walk into a graded quiz. It is the one field in
 * the system that the person being authenticated fully controls, which is
 * exactly why it cannot be an authorisation input (test 13).
 *
 * The only output is a ranked list of suggestions for a human to confirm. This
 * code runs inside the approval Edge Function, never in the browser — students
 * cannot read other roster rows, so the suggestion list must never reach a
 * client (§3.7).
 */

/** Case-folded, punctuation-stripped, token-sorted (§3.4.2). */
export function normaliseName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ')
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  let current = new Array<number>(b.length + 1)

  for (let i = 1; i <= a.length; i++) {
    current[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + cost,
      )
    }
    const swap = previous
    previous = current
    current = swap
  }

  return previous[b.length]!
}

/** 0..1, where 1 is an exact match after normalisation. */
export function nameSimilarity(a: string, b: string): number {
  const x = normaliseName(a)
  const y = normaliseName(b)
  if (x.length === 0 || y.length === 0) return 0
  if (x === y) return 1

  const editRatio = 1 - levenshtein(x, y) / Math.max(x.length, y.length)

  // Token overlap catches "Aditya Kumar Bhansali" vs "Aditya Bhansali", which a
  // pure edit distance scores poorly despite being an obvious human match.
  const tokensA = new Set(x.split(' '))
  const tokensB = new Set(y.split(' '))
  const shared = [...tokensA].filter((t) => tokensB.has(t)).length
  const jaccard = shared / (tokensA.size + tokensB.size - shared)

  return Math.max(0, Math.min(1, 0.6 * editRatio + 0.4 * jaccard))
}

/**
 * Serial-number similarity between the requester's email and a roster row's
 * BITS ID, shown alongside the name score (§3.4.2). An exact serial match is a
 * far stronger signal than any name, and it is the usual reason a derivation
 * gap needs a human in the first place.
 */
export function serialSimilarity(email: string, bitsId: string | null): number {
  if (!bitsId) return 0
  const local = email.split('@')[0] ?? ''
  const emailDigits = local.replace(/\D/g, '')
  const idDigits = bitsId.replace(/\D/g, '')
  if (emailDigits.length < 4 || idDigits.length < 4) return 0

  const emailSerial = emailDigits.slice(-4)
  const idSerial = idDigits.slice(-4)
  if (emailSerial === idSerial) {
    // Same serial and same year is as close to certain as this gets.
    const emailYear = emailDigits.slice(0, 4)
    const idYear = idDigits.slice(0, 4)
    return emailYear === idYear ? 1 : 0.85
  }

  return 1 - levenshtein(emailSerial, idSerial) / 4
}

export interface RosterCandidate {
  rosterId: string
  studentName: string
  bitsId: string | null
  sectionName: string
  /** Already bound rows are excluded from suggestions by the caller. */
  email: string | null
}

export interface MatchSuggestion {
  rosterId: string
  studentName: string
  bitsId: string | null
  sectionName: string
  nameScore: number
  serialScore: number
  /** Combined score used only for ordering the three suggestions. */
  score: number
}

/**
 * Ranks unbound roster rows in a course by similarity and returns the top
 * three, each with a score (§3.5.2). A human confirms every binding.
 */
export function suggestMatches(
  requesterDisplayName: string | null,
  requesterEmail: string,
  submittedBitsId: string | null,
  candidates: readonly RosterCandidate[],
  limit = 3,
): MatchSuggestion[] {
  const scored = candidates.map((candidate) => {
    const nameScore = requesterDisplayName
      ? nameSimilarity(requesterDisplayName, candidate.studentName)
      : 0

    // If the student typed a BITS ID, compare against that first; otherwise
    // fall back to the serial embedded in their email.
    const serialScore = submittedBitsId
      ? candidate.bitsId && candidate.bitsId.trim().toUpperCase() === submittedBitsId.trim().toUpperCase()
        ? 1
        : serialSimilarity(requesterEmail, candidate.bitsId)
      : serialSimilarity(requesterEmail, candidate.bitsId)

    return {
      rosterId: candidate.rosterId,
      studentName: candidate.studentName,
      bitsId: candidate.bitsId,
      sectionName: candidate.sectionName,
      nameScore: round2(nameScore),
      serialScore: round2(serialScore),
      // Serial carries more weight than name because it is not user-editable.
      score: round2(0.65 * serialScore + 0.35 * nameScore),
    }
  })

  return scored
    .sort((a, b) => b.score - a.score || a.studentName.localeCompare(b.studentName))
    .slice(0, limit)
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
