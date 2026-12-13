import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { Devices } from '../src/screens/Devices'
import { routes } from '../src/routes'
import { createMockClient } from '../src/session/mockClient'
import { SessionProvider } from '../src/session/SessionProvider'
import { DEVICES } from '../src/mock/devices'
import { listDevices, rememberDevice, resetDevicesForTest } from '../src/store/devices'
import { resetPrefsForTest } from '../src/store/prefs'
import type { SessionClient } from '../src/session/client'
import { ALICE, createFakeAccountClient } from './fakeAccountClient'

/** The real route table, driven from memory so a test can start anywhere. */
function renderApp(path: string, client: SessionClient = createMockClient({ frozen: true })) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(
    <SessionProvider client={client}>
      <RouterProvider router={router} />
    </SessionProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  resetDevicesForTest()
  resetPrefsForTest()
})

describe('Devices', () => {
  it('lists the paired computers with their presence', () => {
    render(
      <SessionProvider client={createMockClient({ frozen: true })}>
        {/* Fixtures, not this phone's storage — the gallery renders it this way too. */}
        <MemoryDevices />
      </SessionProvider>,
    )
    expect(screen.getByRole('heading', { name: 'Your computers' })).toBeInTheDocument()
    expect(screen.getByText('Studio Mac')).toBeInTheDocument()
    expect(screen.getByText('Online · same network')).toBeInTheDocument()
    expect(screen.getByText('Online · via relay')).toBeInTheDocument()
  })

  it('lists what the store holds, and says when each last worked', () => {
    rememberDevice('dev-1', 'Studio Mac')
    renderApp('/')
    expect(screen.getByText('Studio Mac')).toBeInTheDocument()
    expect(screen.getByText('Not connected yet')).toBeInTheDocument()
  })

  it('explains how to add a computer instead of an empty list', () => {
    render(
      <SessionProvider client={createMockClient({ frozen: true })}>
        <MemoryDevices empty />
      </SessionProvider>,
    )
    expect(screen.getByText('No computers yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a computer' })).toBeInTheDocument()
    // Codes still work, for a computer on someone else's account.
    expect(screen.getByRole('button', { name: 'Have a pairing code?' })).toBeInTheDocument()
  })
})

describe('routing', () => {
  it('sends a signed-out phone to the sign-in screen', async () => {
    renderApp('/', createFakeAccountClient({ status: 'signedOut' }))
    // `/` is not a screen of its own: signed out there is no list to show,
    // so it resolves to onboarding.
    await waitFor(() => expect(screen.getByText(/Sign in, then add your computer/)).toBeInTheDocument())
  })

  it('shows the account’s computers to a signed-in phone', async () => {
    const client = createFakeAccountClient({ status: 'signedIn', account: ALICE }, [
      {
        deviceId: 'desk-1',
        deviceType: 'desktop',
        displayName: 'Studio Mac',
        online: true,
        lastSeenAt: null,
        thisDevice: false,
      },
      {
        deviceId: 'phone-1',
        deviceType: 'phone',
        displayName: 'This phone',
        online: true,
        lastSeenAt: null,
        thisDevice: true,
      },
    ])
    renderApp('/', client)
    await waitFor(() => expect(screen.getByText('Studio Mac')).toBeInTheDocument())
    // Phones are on the account too, but they are not something to connect to.
    expect(screen.queryByText('This phone')).not.toBeInTheDocument()
    expect(listDevices().map((device) => device.presence)).toEqual(['online'])
  })

  it('keeps showing known computers when the server cannot be reached', async () => {
    rememberDevice('dev-1', 'Studio Mac')
    const client = createFakeAccountClient({ status: 'unknown' })
    client.loadAccount = vi.fn(async () => {
      throw new Error('offline')
    })
    renderApp('/', client)
    await waitFor(() => expect(screen.getByText('Studio Mac')).toBeInTheDocument())
  })

  it('answers an unknown path with a 404 rather than a silent redirect', () => {
    renderApp('/nope')
    expect(screen.getByText('No such page')).toBeInTheDocument()
    expect(screen.getByText('/nope')).toBeInTheDocument()
  })

  it('reaches the landing page from onboarding', async () => {
    const user = userEvent.setup()
    renderApp('/welcome')
    await user.click(screen.getByRole('button', { name: 'What is this?' }))
    await waitFor(() => expect(screen.getByText(/Set up once. Then just open it/)).toBeInTheDocument())
  })

  it('offers both ways in from the landing page nav', async () => {
    const user = userEvent.setup()
    renderApp('/landing')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Get started' })).toBeInTheDocument())

    // Closed until asked: the choice is the button's whole job.
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    expect(screen.getByRole('menuitem', { name: /Set up this computer/ })).toBeInTheDocument()

    // Escape and an outside click both close it without choosing.
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    await user.click(screen.getByText(/Set up once. Then just open it/))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    // Connecting starts at sign-in, whatever device this is.
    await user.click(screen.getByRole('button', { name: 'Get started' }))
    await user.click(screen.getByRole('menuitem', { name: /Connect to a computer/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'What is this?' })).toBeInTheDocument())
  })

  it('opens the install guide from the empty device list', async () => {
    const user = userEvent.setup()
    renderApp('/')
    await user.click(screen.getByRole('button', { name: 'Add a computer' }))
    await waitFor(() =>
      expect(screen.getByText('Then add it to your account, once')).toBeInTheDocument(),
    )
  })
})

describe('removing a pairing', () => {
  it('asks first, and only forgets the device on confirmation', async () => {
    const user = userEvent.setup()
    rememberDevice('dev-1', 'Studio Mac')
    renderApp('/device/dev-1')

    await user.click(screen.getByRole('button', { name: /Remove this pairing/ }))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()

    // Backing out leaves it alone — this is the one action with no undo.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(listDevices()).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: /Remove this pairing/ }))
    await user.click(screen.getByRole('button', { name: 'Remove pairing' }))
    await waitFor(() => expect(listDevices()).toHaveLength(0))
  })
})

describe('pairing hand-off', () => {
  it('remembers the computer it just paired with', async () => {
    const router = createMemoryRouter(routes, {
      initialEntries: [
        { pathname: '/pair/done', state: { deviceId: 'dev-9', displayName: 'Studio Mac' } },
      ],
    })
    render(
      <SessionProvider client={createMockClient({ frozen: true })}>
        <RouterProvider router={router} />
      </SessionProvider>,
    )
    expect(await screen.findByText('Paired')).toBeInTheDocument()

    // The record exists before the user presses anything: closing the tab here
    // must not lose a pairing the server already made.
    const user = userEvent.setup()
    await user.clear(screen.getByLabelText('Computer name'))
    await user.type(screen.getByLabelText('Computer name'), 'Desk Mac')
    await user.click(screen.getByRole('button', { name: 'Later' }))
    await waitFor(() => expect(screen.getByText('Desk Mac')).toBeInTheDocument())
  })
})

/* Devices takes its list as a prop so the gallery and these tests can render a
 * fixed one; without the prop it reads this phone's storage. */
function MemoryDevices({ empty = false }: { empty?: boolean }) {
  const router = createMemoryRouter(
    [{ path: '/', element: <Devices devices={empty ? [] : DEVICES} /> }],
    { initialEntries: ['/'] },
  )
  return <RouterProvider router={router} />
}
