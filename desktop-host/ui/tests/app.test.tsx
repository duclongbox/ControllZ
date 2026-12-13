import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from '../src/App'
import type { HostState } from '../src/bridge'
import { mockBridge, sampleState } from '../src/mockBridge'

function start(overrides: Partial<HostState> = {}) {
  const host = mockBridge({ ...sampleState, ...overrides })
  render(<App bridge={host.bridge} />)
  return host
}

const session = {
  id: 's1',
  peerDeviceId: 'p1',
  peerDisplayName: 'Pixel 9',
  startedAt: new Date(Date.now() - 65_000).toISOString(),
  connected: true,
  width: 1920,
  height: 1080,
  audio: true,
  input: true,
}

describe('host window', () => {
  it('asks for the state on start and shows a signed-in host as ready', async () => {
    const host = start()
    expect(await screen.findByRole('heading', { name: 'Ready' })).toBeInTheDocument()
    expect(screen.getByText('sam@example.com')).toBeInTheDocument()
    expect(host.sent[0]).toEqual({ type: 'getState' })
  })

  it('puts macOS permissions before everything else, and lets them be skipped', async () => {
    const host = start({ platform: { ...sampleState.platform, screenRecording: false, accessibility: false } })
    expect(await screen.findByRole('heading', { name: /Allow Remote Host/ })).toBeInTheDocument()

    await userEvent.click(screen.getAllByRole('button', { name: 'Allow' })[0])
    expect(host.sent).toContainEqual({ type: 'requestScreenRecording' })
    expect(host.sent).toContainEqual({ type: 'openScreenRecordingSettings' })

    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeInTheDocument()
  })

  it('does not ask for permissions where the OS has none', async () => {
    start({ platform: { ...sampleState.platform, os: 'windows', screenRecording: null } })
    expect(await screen.findByRole('heading', { name: 'Ready' })).toBeInTheDocument()
  })

  it('shows sign-in while the computer is in no account, and opens the link through the host', async () => {
    const host = start({ account: null, devices: [], link: { url: 'https://x.example/link?req=abc', expiresAt: '' } })
    expect(await screen.findByRole('heading', { name: 'Sign in to finish setup' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Sign in with your browser' }))
    // The page names no URL: the host opens its own link.
    expect(host.sent).toContainEqual({ type: 'openLink' })
    expect(screen.getByText(/Finish signing in in your browser/)).toBeInTheDocument()

    // The server links the account; the host pushes; the screen moves on.
    act(() => host.push({ ...sampleState }))
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeInTheDocument()
  })

  it('cannot open a sign-in link while offline', async () => {
    start({ account: null, phase: 'offline', link: null })
    expect(await screen.findByText(/Cannot reach the server/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in with your browser' })).toBeDisabled()
  })

  it('shows who is connected and stops the session', async () => {
    const host = start({ session })
    expect(await screen.findByRole('heading', { name: 'Sharing this screen' })).toBeInTheDocument()
    expect(screen.getByText('Pixel 9 is viewing this computer.')).toBeInTheDocument()
    expect(screen.getByText('1920 × 1080')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }))
    expect(host.sent).toContainEqual({ type: 'stopSession' })
    expect(screen.getByRole('heading', { name: 'Ready' })).toBeInTheDocument()
  })

  it('brings Home back when a session starts on another tab', async () => {
    const host = start()
    await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument()

    act(() => host.push({ ...sampleState, session }))
    expect(screen.getByRole('heading', { name: 'Sharing this screen' })).toBeInTheDocument()
  })

  it('shows the pairing code with a QR code and can ask for a new one', async () => {
    const host = start()
    await userEvent.click(await screen.findByRole('button', { name: 'Pair with a code instead' }))
    expect(screen.getByLabelText('Pairing code')).toHaveTextContent('K7MQ-4P2X')
    expect(screen.getByRole('img', { name: 'Pairing QR code' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'New code' }))
    expect(host.sent).toContainEqual({ type: 'newPairCode' })
  })

  it('removes a device only after a second press, and never offers it for this computer', async () => {
    const host = start()
    await userEvent.click(await screen.findByRole('button', { name: 'Devices' }))
    expect(host.sent).toContainEqual({ type: 'refreshDevices' })
    expect(screen.getByText('This computer')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(host.sent.some((c) => c.type === 'removeDevice')).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'Remove Pixel 9' }))
    expect(host.sent).toContainEqual({ type: 'removeDevice', deviceId: sampleState.devices[1].deviceId })
    expect(screen.queryByText('Pixel 9')).not.toBeInTheDocument()
  })

  it('toggles start at login and reflects what the host answers', async () => {
    const host = start()
    await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    const toggle = screen.getByRole('switch', { name: 'Start at login' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')

    await userEvent.click(toggle)
    expect(host.sent).toContainEqual({ type: 'setStartAtLogin', on: true })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
  })

  it('signs out after confirmation and returns to sign-in', async () => {
    const host = start()
    await userEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(host.sent.some((c) => c.type === 'signOut')).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'Sign out now' }))
    expect(host.sent).toContainEqual({ type: 'signOut' })
    expect(screen.getByRole('heading', { name: 'Sign in to finish setup' })).toBeInTheDocument()
  })

  it('shows the engine’s last error', async () => {
    start({ lastError: 'Could not start screen capture for the session' })
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(/Could not start screen capture/)).toBeInTheDocument()
  })
})
