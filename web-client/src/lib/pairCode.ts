/* Pairing-code vocabulary, mirroring shared/schemas/pairCodeIssued.schema.json
 * and PairingCodeStore on the server.
 *
 * Eight characters with the look-alikes (0 O 1 I L) removed, so a code read
 * off a screen cannot be mistyped into a different valid one. Shown as
 * XXXX-XXXX; sent with no separator. */

export const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const PAIR_CODE_LENGTH = 8

/** Uppercases and keeps only alphabet characters, capped at the code length. */
export function normalisePairCode(raw: string): string {
  let out = ''
  for (const char of raw.toUpperCase()) {
    if (out.length === PAIR_CODE_LENGTH) break
    if (PAIR_CODE_ALPHABET.includes(char)) out += char
  }
  return out
}

/** `ABCD2345` → `ABCD-2345`. Partial codes are returned as they are. */
export function formatPairCode(code: string): string {
  const half = PAIR_CODE_LENGTH / 2
  return code.length > half ? `${code.slice(0, half)}-${code.slice(half)}` : code
}
