import { describe, expect, it } from 'vitest'
import { formatPairCode, normalisePairCode, PAIR_CODE_ALPHABET } from '../src/lib/pairCode'

describe('pairCode', () => {
  it('normalises typed and pasted codes to the canonical form', () => {
    expect(normalisePairCode('abcd-2345')).toBe('ABCD2345')
    expect(normalisePairCode(' ABCD 2345 ')).toBe('ABCD2345')
    expect(normalisePairCode('ABCD23456789')).toBe('ABCD2345')
  })

  it('drops characters that are not in the alphabet', () => {
    for (const lookAlike of ['0', 'O', '1', 'I', 'L']) {
      expect(PAIR_CODE_ALPHABET).not.toContain(lookAlike)
    }
    expect(normalisePairCode('0O1IL')).toBe('')
  })

  it('formats as two groups of four', () => {
    expect(formatPairCode('ABCD2345')).toBe('ABCD-2345')
    expect(formatPairCode('ABC')).toBe('ABC')
  })
})
