import { describe, expect, it } from 'vitest'
import { parseIceServers } from '../src/session/iceServers'

describe('parseIceServers', () => {
  it('is null for a session with no relay', () => {
    expect(parseIceServers(null)).toBeNull()
    expect(parseIceServers(undefined)).toBeNull()
    expect(parseIceServers([])).toBeNull()
  })

  it('drops the explicit nulls a STUN entry arrives with', () => {
    expect(parseIceServers([{ urls: ['stun:s:3478'], username: null, credential: null }])).toEqual([
      { urls: ['stun:s:3478'] },
    ])
  })

  it('keeps TURN credentials', () => {
    expect(
      parseIceServers([{ urls: ['turn:t:3478?transport=udp'], username: 'u', credential: 'c' }]),
    ).toEqual([{ urls: ['turn:t:3478?transport=udp'], username: 'u', credential: 'c' }])
  })

  it('skips malformed entries instead of failing the session', () => {
    expect(
      parseIceServers([
        'nonsense',
        null,
        { urls: [] },
        { urls: ['http://not-ice', 42] },
        { urls: 'turns:t:443?transport=tcp', username: 'u', credential: 'c' },
      ]),
    ).toEqual([{ urls: ['turns:t:443?transport=tcp'], username: 'u', credential: 'c' }])
  })
})
