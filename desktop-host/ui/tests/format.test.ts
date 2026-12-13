import { describe, expect, it } from 'vitest'
import { formatDuration, formatLastSeen, formatPairCode, pairCodeUrl, secondsSince, secondsUntil } from '../src/format'

describe('format', () => {
  it('groups a pairing code the way the phone does', () => {
    expect(formatPairCode('K7MQ4P2X')).toBe('K7MQ-4P2X')
    expect(formatPairCode('K7M')).toBe('K7M')
  })

  it('formats durations, switching to hours when there are some', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(3723)).toBe('1:02:03')
    expect(formatDuration(-5)).toBe('0:00')
  })

  it('counts to and from timestamps without going negative', () => {
    const now = Date.parse('2026-11-14T12:00:00Z')
    expect(secondsUntil('2026-11-14T12:04:00Z', now)).toBe(240)
    expect(secondsUntil('2026-11-14T11:00:00Z', now)).toBe(0)
    expect(secondsUntil('not a date', now)).toBe(0)
    expect(secondsSince('2026-11-14T11:59:30Z', now)).toBe(30)
    expect(secondsSince('2026-11-14T13:00:00Z', now)).toBe(0)
  })

  it('describes when a device was last seen', () => {
    const now = Date.parse('2026-11-14T12:00:00Z')
    expect(formatLastSeen(null, now)).toBe('Never connected')
    expect(formatLastSeen('2026-11-14T11:59:50Z', now)).toBe('Last seen just now')
    expect(formatLastSeen('2026-11-14T11:30:00Z', now)).toBe('Last seen 30 min ago')
    expect(formatLastSeen('2026-11-14T09:00:00Z', now)).toBe('Last seen 3 h ago')
    expect(formatLastSeen('2026-11-13T09:00:00Z', now)).toBe('Last seen 1 day ago')
  })

  it('builds the link the pairing QR code carries', () => {
    expect(pairCodeUrl('https://app.example.com/', 'K7MQ4P2X')).toBe('https://app.example.com/pair/code?c=K7MQ4P2X')
  })
})
