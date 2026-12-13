import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { safeNext } from '../src/lib/safeNext'
import { routes } from '../src/routes'
import { SessionProvider } from '../src/session/SessionProvider'
import { listDevices, resetDevicesForTest } from '../src/store/devices'
import { resetPrefsForTest } from '../src/store/prefs'
import type { AccountState } from '../src/session/wsClient'
import { ALICE, createFakeAccountClient } from './fakeAccountClient'

function renderAt(path: string, client: ReturnType<typeof createFakeAccountClient>) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <SessionProvider client={client}>
      <RouterProvider router={router} />
    </SessionProvider>,
  )
  return router
}

const signedIn: AccountState = { status: 'signedIn', account: ALICE }

beforeEach(() => {
  localStorage.clear()
  resetDevicesForTest()
  resetPrefsForTest()
})

describe('linking a desktop', () => {
  it('sends a signed-out browser to sign in first, and back afterwards', async () => {
    const router = renderAt('/link?req=TOKEN', createFakeAccountClient({ status: 'signedOut' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
    expect(router.state.location.search).toBe(`?next=${encodeURIComponent('/link?req=TOKEN')}`)
  })

  it('asks before adding, names the account, and warns against being talked into it', async () => {
    const user = userEvent.setup()
    const client = createFakeAccountClient(signedIn)
    renderAt('/link?req=TOKEN', client)

    await waitFor(() =>
      expect(screen.getByText('Add Studio Mac to your account?')).toBeInTheDocument(),
    )
    expect(client.lookupLinkRequest).toHaveBeenCalledWith('TOKEN')
    expect(screen.getByText(/Alice \(alice@example.com\)/)).toBeInTheDocument()
    expect(screen.getByText(/If someone asked you to open it/)).toBeInTheDocument()
    expect(client.approveLinkRequest).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Add Studio Mac' }))

    await waitFor(() => expect(screen.getByText('Studio Mac is on your account')).toBeInTheDocument())
    expect(client.approveLinkRequest).toHaveBeenCalledWith('TOKEN')
    expect(listDevices().map((device) => device.id)).toEqual(['desk-1'])
  })

  it('cancelling adds nothing', async () => {
    const user = userEvent.setup()
    const client = createFakeAccountClient(signedIn)
    const router = renderAt('/link?req=TOKEN', client)

    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(client.approveLinkRequest).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/')
  })

  it('says so when the link has expired', async () => {
    const client = createFakeAccountClient(signedIn)
    client.lookupLinkRequest = vi.fn(async () => {
      throw new Error('invalid')
    })
    renderAt('/link?req=OLD', client)

    await waitFor(() => expect(screen.getByText('This link has expired')).toBeInTheDocument())
  })
})

describe('account settings', () => {
  const devices = [
    {
      deviceId: 'phone-1',
      deviceType: 'phone' as const,
      displayName: 'This phone',
      online: true,
      lastSeenAt: null,
      thisDevice: true,
    },
    {
      deviceId: 'phone-2',
      deviceType: 'phone' as const,
      displayName: 'Old phone',
      online: false,
      lastSeenAt: null,
      thisDevice: false,
    },
  ]

  it('removes another device only after confirming', async () => {
    const user = userEvent.setup()
    const client = createFakeAccountClient(signedIn, devices)
    renderAt('/settings', client)

    await waitFor(() => expect(screen.getByText('Old phone')).toBeInTheDocument())
    // This device has no Remove button: leaving is "Sign out".
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(client.removeDevice).not.toHaveBeenCalled()
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))

    await waitFor(() => expect(screen.queryByText('Old phone')).not.toBeInTheDocument())
    expect(client.removeDevice).toHaveBeenCalledWith('phone-2')
  })

  it('signing out removes this device and returns to sign-in', async () => {
    const user = userEvent.setup()
    const client = createFakeAccountClient(signedIn, devices)
    client.removeDevice = vi.fn(async () => client.setAccount({ status: 'signedOut' }))
    const router = renderAt('/settings', client)

    await waitFor(() => expect(screen.getByText('Old phone')).toBeInTheDocument())
    await user.click(screen.getByText('Sign out of this device'))
    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/welcome'))
    expect(client.removeDevice).toHaveBeenCalledWith('phone-1')
  })
})

describe('safeNext', () => {
  it('keeps in-app paths and drops anything that could leave the app', () => {
    expect(safeNext('/link?req=abc')).toBe('/link?req=abc')
    expect(safeNext('//evil.example/x')).toBeNull()
    expect(safeNext('/\\evil.example')).toBeNull()
    expect(safeNext('https://evil.example')).toBeNull()
    expect(safeNext('javascript:alert(1)')).toBeNull()
    expect(safeNext(null)).toBeNull()
  })
})

describe('pairing from the desktop app’s QR code', () => {
  it('submits a scanned code without it being typed', async () => {
    const client = createFakeAccountClient(signedIn)
    vi.mocked(client.pairWithCode).mockResolvedValue({ deviceId: 'desk-9', displayName: 'Studio Mac' })
    const router = renderAt('/pair/code?c=k7mq-4p2x', client)

    await waitFor(() => expect(client.pairWithCode).toHaveBeenCalledWith('K7MQ4P2X'))
    expect(client.pairWithCode).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(router.state.location.pathname).toBe('/pair/done'))
  })

  it('leaves an incomplete scanned code for the user to finish', async () => {
    const client = createFakeAccountClient(signedIn)
    renderAt('/pair/code?c=K7MQ', client)

    expect(await screen.findByText('Enter the code')).toBeInTheDocument()
    expect(client.pairWithCode).not.toHaveBeenCalled()
  })
})
