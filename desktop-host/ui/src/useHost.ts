import { useCallback, useEffect, useState } from 'react'
import type { HostBridge, HostCommand, HostState } from './bridge'

export type Send = (command: HostCommand) => void

/**
 * The host's state, kept current two ways: the host pushes on every engine
 * change, and each command's reply carries the state after it — which is how
 * things the engine does not report (a permission, start-at-login) arrive.
 */
export function useHost(bridge: HostBridge): { state: HostState | null; send: Send } {
  const [state, setState] = useState<HostState | null>(null)

  const send = useCallback<Send>(
    (command) => {
      bridge
        .send(command)
        .then((next) => {
          if (next) setState(next)
        })
        .catch(() => {
          // The window is closing, or the host refused the command; the
          // state on screen is still the last true one.
        })
    },
    [bridge],
  )

  useEffect(() => {
    const unsubscribe = bridge.subscribe(setState)
    send({ type: 'getState' })
    return unsubscribe
  }, [bridge, send])

  return { state, send }
}

/** `Date.now()`, re-read every second while mounted. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}
