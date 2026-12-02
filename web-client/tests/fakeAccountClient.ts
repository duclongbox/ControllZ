import { vi } from 'vitest'
import type { Account, AccountDevice } from '../src/protocol/types'
import { createMockClient } from '../src/session/mockClient'
import type { AccountState, WsSessionClient } from '../src/session/wsClient'

export const ALICE: Account = { userId: 'u-1', displayName: 'Alice', email: 'alice@example.com' }

/**
 * The mock session driver plus a scriptable account half, so screens that
 * branch on sign-in can be rendered in each state without a server.
 */
export function createFakeAccountClient(
  initial: AccountState,
  devices: AccountDevice[] = [],
): WsSessionClient & { setAccount(next: AccountState): void } {
  let account = initial
  const listeners = new Set<() => void>()
  const setAccount = (next: AccountState) => {
    account = next
    for (const listener of listeners) listener()
  }
  return {
    ...createMockClient({ frozen: true }),
    setAccount,
    pairWithCode: vi.fn(),
    getAccount: () => account,
    subscribeAccount(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    loadAccount: vi.fn(async () => account),
    requestSignInNonce: vi.fn(async () => 'nonce-1'),
    signInWithGoogle: vi.fn(async () => {
      setAccount({ status: 'signedIn', account: ALICE })
      return ALICE
    }),
    listAccountDevices: vi.fn(async () => devices),
    removeDevice: vi.fn(async () => {}),
    lookupLinkRequest: vi.fn(async () => ({
      desktopDisplayName: 'Studio Mac',
      expiresAt: '2026-01-01T00:10:00Z',
    })),
    approveLinkRequest: vi.fn(async () => ({ deviceId: 'desk-1', displayName: 'Studio Mac' })),
  }
}
