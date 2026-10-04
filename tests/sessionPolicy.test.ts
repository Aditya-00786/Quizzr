/**
 * A sign-in's maximum age: 12 hours on staff pages, 7 days elsewhere, never
 * during a quiz — and counted from when the person authenticated, which the
 * access token's `amr` claim records and every refresh carries over.
 */

import { describe, expect, it } from 'vitest'
import {
  STAFF_MAX_SESSION_MS,
  STUDENT_MAX_SESSION_MS,
  isLiveSurface,
  sessionTimeLeft,
} from '@core/sessionPolicy.ts'
import { authenticatedAtOf } from '@data/auth.ts'

const HOUR = 60 * 60 * 1000
const T0 = Date.UTC(2026, 9, 5, 8, 0, 0)

describe('isLiveSurface', () => {
  it('exempts the student quiz, live control and the projector', () => {
    expect(isLiveSurface('/join/WDTAP6')).toBe(true)
    expect(isLiveSurface('/project/0198-abc')).toBe(true)
    expect(isLiveSurface('/admin/sessions/0198-abc')).toBe(true)
    expect(isLiveSurface('/admin/sessions/0198-abc/')).toBe(true)
  })

  it('does not exempt the pages around a quiz', () => {
    expect(isLiveSurface('/admin/sessions/0198-abc/results')).toBe(false)
    expect(isLiveSurface('/admin')).toBe(false)
    expect(isLiveSurface('/admin/courses/c1/quizzes')).toBe(false)
    expect(isLiveSurface('/')).toBe(false)
    expect(isLiveSurface('/me')).toBe(false)
  })
})

describe('sessionTimeLeft', () => {
  it('gives staff pages 12 hours', () => {
    expect(STAFF_MAX_SESSION_MS).toBe(12 * HOUR)
    expect(sessionTimeLeft(T0, '/admin', T0 + 11 * HOUR)).toBe(HOUR)
    expect(sessionTimeLeft(T0, '/admin/courses/c1', T0 + 12 * HOUR)).toBe(0)
  })

  it('gives student pages 7 days', () => {
    expect(STUDENT_MAX_SESSION_MS).toBe(7 * 24 * HOUR)
    expect(sessionTimeLeft(T0, '/', T0 + 13 * HOUR)).toBeGreaterThan(0)
    expect(sessionTimeLeft(T0, '/me', T0 + 7 * 24 * HOUR + 1)).toBeLessThan(0)
  })

  it('never ends a sign-in mid-quiz, however old', () => {
    expect(sessionTimeLeft(T0, '/admin/sessions/s1', T0 + 30 * HOUR)).toBeNull()
    expect(sessionTimeLeft(T0, '/join/WDTAP6', T0 + 30 * 24 * HOUR)).toBeNull()
  })
})

function token(claims: Record<string, unknown>): string {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`
}

describe('authenticatedAtOf', () => {
  it('reads the authentication time from the amr claim, not the refresh time', () => {
    const at = token({ iat: 1_800_000_000, amr: [{ method: 'id_token', timestamp: 1_759_651_200 }] })
    expect(authenticatedAtOf(at)).toBe(1_759_651_200_000)
  })

  it('takes the latest method when there are several', () => {
    const at = token({
      amr: [
        { method: 'password', timestamp: 1_759_651_200 },
        { method: 'totp', timestamp: 1_759_654_800 },
      ],
    })
    expect(authenticatedAtOf(at)).toBe(1_759_654_800_000)
  })

  it('returns null when the token does not say', () => {
    expect(authenticatedAtOf(token({ iat: 1_800_000_000 }))).toBeNull()
    expect(authenticatedAtOf('not-a-jwt')).toBeNull()
  })
})
