/**
 * UUIDv7 and join codes (PRD §2.4).
 *
 * App-generated UUIDv7 means an export/import preserves IDs, so a future
 * migration needs no foreign-key remapping pass (Appendix A.2). It also sorts
 * by creation time, which makes raw table scans during an incident readable.
 *
 * `crypto` is a platform global in browsers, Node and Deno — not a vendor
 * import — so core/ stays clean.
 */

const HEX = '0123456789abcdef'

export function uuidv7(now: number = Date.now()): string {
  const bytes = new Uint8Array(16)

  // 48-bit big-endian millisecond timestamp
  bytes[0] = (now / 2 ** 40) & 0xff
  bytes[1] = (now / 2 ** 32) & 0xff
  bytes[2] = (now / 2 ** 24) & 0xff
  bytes[3] = (now / 2 ** 16) & 0xff
  bytes[4] = (now / 2 ** 8) & 0xff
  bytes[5] = now & 0xff

  const random = new Uint8Array(10)
  crypto.getRandomValues(random)
  bytes.set(random, 6)

  bytes[6] = (bytes[6]! & 0x0f) | 0x70 // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80 // RFC 4122 variant

  let out = ''
  for (let i = 0; i < 16; i++) {
    const b = bytes[i]!
    out += HEX[b >> 4]! + HEX[b & 0x0f]!
    if (i === 3 || i === 5 || i === 7 || i === 9) out += '-'
  }
  return out
}

/**
 * Join codes are read off a projector at 15 metres and typed on a phone, so the
 * alphabet excludes every pair a student could confuse: no O/0, no I/1, no S/5,
 * no B/8, no Z/2.
 */
const JOIN_CODE_ALPHABET = 'ACDEFGHJKLMNPQRTUVWXY34679'
export const JOIN_CODE_LENGTH = 6

export function generateJoinCode(random: () => number = Math.random): string {
  let code = ''
  for (let i = 0; i < JOIN_CODE_LENGTH; i++) {
    code += JOIN_CODE_ALPHABET[Math.floor(random() * JOIN_CODE_ALPHABET.length)]!
  }
  return code
}

export function isValidJoinCode(code: string): boolean {
  return new RegExp(`^[${JOIN_CODE_ALPHABET}]{${JOIN_CODE_LENGTH}}$`).test(code.toUpperCase())
}
