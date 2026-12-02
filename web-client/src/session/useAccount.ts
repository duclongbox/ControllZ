import { useEffect, useState, useSyncExternalStore } from 'react'
import type { AccountDevice } from '../protocol/types'
import { syncAccountDesktops } from '../store/devices'
import type { SessionClient } from './client'
import { useSessionClient } from './useSession'
import type { AccountState, WsSessionClient } from './wsClient'

/** The real client has the account half of the protocol; the dev gallery's mock does not. */
export function asAccountClient(client: SessionClient): WsSessionClient | null {
  return 'getAccount' in client ? (client as WsSessionClient) : null
}

/* The mock driver renders screens offline. It has no account, so it behaves
 * as a signed-in one: every screen it is used for is past sign-in. */
const MOCK_ACCOUNT: AccountState = {
  status: 'signedIn',
  account: { userId: 'mock', displayName: 'Demo account', email: null },
}
const noSubscribe = () => () => {}
const mockAccount = () => MOCK_ACCOUNT

export type AccountView = AccountState | { status: 'unreachable' }

/** Whether this device is signed in, asking the server on first use. */
export function useAccount(): AccountView {
  const client = asAccountClient(useSessionClient())
  const state = useSyncExternalStore(
    client ? client.subscribeAccount : noSubscribe,
    client ? client.getAccount : mockAccount,
  )
  const [unreachable, setUnreachable] = useState(false)

  useEffect(() => {
    if (!client || client.getAccount().status !== 'unknown') return
    let live = true
    client.loadAccount().then(
      () => live && setUnreachable(false),
      () => live && setUnreachable(true),
    )
    return () => {
      live = false
    }
  }, [client])

  return state.status === 'unknown' && unreachable ? { status: 'unreachable' } : state
}

const REFRESH_MS = 20_000

/**
 * Keeps the local device list in step with the account's desktops while
 * signed in: on mount, when the page comes back into view, and on a slow timer
 * so presence ("online") does not go stale on an open home screen.
 */
export function useAccountDesktops(account: AccountView): void {
  const client = asAccountClient(useSessionClient())
  const signedIn = account.status === 'signedIn'

  useEffect(() => {
    if (!client || !signedIn) return
    let live = true
    const refresh = () => {
      if (document.visibilityState !== 'visible') return
      client.listAccountDevices().then(
        (devices: AccountDevice[]) => {
          if (live) syncAccountDesktops(devices.filter((d) => d.deviceType === 'desktop'))
        },
        () => {
          /* keep what is shown; the next refresh tries again */
        },
      )
    }
    refresh()
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [client, signedIn])
}
