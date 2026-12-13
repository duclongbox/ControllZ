import type { HostBridge, HostCommand, HostState } from './bridge'

/** A signed-in host with one other device, for working on the UI in a browser. */
export const sampleState: HostState = {
  phase: 'online',
  deviceId: '7b1c2f1e-0000-4000-8000-000000000001',
  displayName: 'Studio Mac',
  account: { userId: 'u1', displayName: 'Sam Example', email: 'sam@example.com' },
  link: null,
  pairCode: { code: 'K7MQ4P2X', expiresAt: new Date(Date.now() + 240_000).toISOString() },
  session: null,
  devices: [
    {
      deviceId: '7b1c2f1e-0000-4000-8000-000000000001',
      deviceType: 'desktop',
      displayName: 'Studio Mac',
      online: true,
      lastSeenAt: null,
      thisDevice: true,
    },
    {
      deviceId: '7b1c2f1e-0000-4000-8000-000000000002',
      deviceType: 'phone',
      displayName: 'Pixel 9',
      online: false,
      lastSeenAt: new Date(Date.now() - 3_600_000).toISOString(),
      thisDevice: false,
    },
  ],
  lastError: null,
  platform: {
    os: 'mac',
    screenRecording: true,
    accessibility: true,
    startAtLoginSupported: true,
    startAtLogin: false,
    version: 'dev',
    signalingUrl: 'ws://localhost:8080/ws',
    webUrl: 'http://localhost:5173',
  },
}

/**
 * Stands in for the native host: holds a state, applies the commands that
 * have an obvious local effect, and records everything it was sent.
 */
export function mockBridge(initial: HostState = sampleState) {
  let state = initial
  const listeners = new Set<(state: HostState) => void>()
  const sent: HostCommand[] = []

  function push(next: HostState) {
    state = next
    for (const listener of listeners) listener(state)
  }

  const bridge: HostBridge = {
    async send(command) {
      sent.push(command)
      switch (command.type) {
        case 'stopSession':
          state = { ...state, session: null }
          break
        case 'removeDevice':
          state = { ...state, devices: state.devices.filter((d) => d.deviceId !== command.deviceId) }
          break
        case 'signOut':
          state = { ...state, account: null, devices: [], link: { url: 'http://localhost:5173/link?req=x', expiresAt: '' } }
          break
        case 'setStartAtLogin':
          state = { ...state, platform: { ...state.platform, startAtLogin: command.on } }
          break
        default:
          break
      }
      return state
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return { bridge, sent, push }
}

/**
 * Sample states for looking at each screen in a browser: `npm run dev`, then
 * open `#signin`, `#permissions`, `#session` or `#offline`. Anything else is
 * the signed-in sample.
 */
export function previewState(name: string): HostState {
  switch (name) {
    case 'signin':
      return {
        ...sampleState,
        account: null,
        devices: [],
        link: { url: 'http://localhost:5173/link?req=sample', expiresAt: '' },
      }
    case 'permissions':
      return { ...sampleState, platform: { ...sampleState.platform, screenRecording: true, accessibility: false } }
    case 'offline':
      return { ...sampleState, phase: 'offline' }
    case 'session':
      return {
        ...sampleState,
        session: {
          id: 'sample',
          peerDeviceId: sampleState.devices[1].deviceId,
          peerDisplayName: 'Pixel 9',
          startedAt: new Date(Date.now() - 754_000).toISOString(),
          connected: true,
          width: 1920,
          height: 1080,
          audio: true,
          input: true,
        },
      }
    default:
      return sampleState
  }
}
