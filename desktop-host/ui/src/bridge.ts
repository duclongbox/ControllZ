// The page's half of the bridge to the native host (src/ui/app_main.cpp).
//
// Two directions:
//   page → host   `window.host({type: ...})`, bound by the webview. Every call
//                 resolves with the state as it stands after the call.
//   host → page   `window.__hostState(state)`, called whenever the engine
//                 reports a change.
//
// The shapes here are written by encodeHostState() and read by
// parseBridgeCommand() in desktop-host/src/ui/ui_bridge.cpp. Change one side
// and the other in the same commit; ui_bridge_test.cpp pins the C++ half.

export interface HostAccount {
  userId: string
  displayName: string
  email: string | null
}

export interface HostSession {
  id: string
  peerDeviceId: string
  peerDisplayName: string | null
  /** ISO-8601, UTC. */
  startedAt: string
  /** False while the peer connection is still being set up. */
  connected: boolean
  width: number
  height: number
  audio: boolean
  input: boolean
}

export interface HostDevice {
  deviceId: string
  deviceType: 'desktop' | 'phone'
  displayName: string
  online: boolean
  lastSeenAt: string | null
  thisDevice: boolean
}

export interface HostPlatform {
  os: 'mac' | 'windows' | string
  /** null where the OS has no such permission. */
  screenRecording: boolean | null
  accessibility: boolean
  startAtLoginSupported: boolean
  startAtLogin: boolean
  version: string
  signalingUrl: string
  webUrl: string
}

export interface HostState {
  phase: 'connecting' | 'online' | 'offline'
  deviceId: string | null
  displayName: string
  account: HostAccount | null
  /** The sign-in link for this computer, while it is not in an account. */
  link: { url: string; expiresAt: string } | null
  pairCode: { code: string; expiresAt: string } | null
  session: HostSession | null
  devices: HostDevice[]
  lastError: string | null
  platform: HostPlatform
}

/** True when macOS still has to be asked for something the host needs. */
export function needsPermissions(platform: HostPlatform): boolean {
  return platform.os === 'mac' && (platform.screenRecording === false || !platform.accessibility)
}

export type HostCommand =
  | { type: 'getState' }
  | { type: 'stopSession' }
  | { type: 'refreshDevices' }
  | { type: 'removeDevice'; deviceId: string }
  | { type: 'signOut' }
  | { type: 'newLink' }
  | { type: 'newPairCode' }
  /** Opens the sign-in link in the browser. The host picks the URL, not the page. */
  | { type: 'openLink' }
  | { type: 'requestScreenRecording' }
  | { type: 'requestAccessibility' }
  | { type: 'openScreenRecordingSettings' }
  | { type: 'openAccessibilitySettings' }
  | { type: 'setStartAtLogin'; on: boolean }
  | { type: 'hideWindow' }
  | { type: 'quit' }

export interface HostBridge {
  send(command: HostCommand): Promise<HostState | null>
  /** Calls `listener` on every pushed state; returns the unsubscribe. */
  subscribe(listener: (state: HostState) => void): () => void
}

declare global {
  interface Window {
    host?: (command: HostCommand) => Promise<unknown>
    __hostState?: (state: HostState) => void
  }
}

function isHostState(value: unknown): value is HostState {
  return typeof value === 'object' && value !== null && 'phase' in value && 'platform' in value
}

/** The bridge the webview provides, or null in a plain browser (`npm run dev`). */
export function nativeBridge(): HostBridge | null {
  const call = window.host
  if (!call) return null
  const listeners = new Set<(state: HostState) => void>()
  window.__hostState = (state) => {
    for (const listener of listeners) listener(state)
  }
  return {
    async send(command) {
      const reply = await call(command)
      return isHostState(reply) ? reply : null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
