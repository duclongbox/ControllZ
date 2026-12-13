import { Navigate } from 'react-router-dom'
import { InlineWait } from '../components/Feedback'
import { Screen } from '../components/Screen'
import { useIsDesktop } from '../lib/hooks'
import { useAccount, useAccountDesktops } from '../session/useAccount'
import { useDevices } from '../store/devices'
import { Devices } from './Devices'

/**
 * What `/` is, which depends on who is asking.
 *
 * Signed in, this is the device list: every desktop in the account, plus any
 * paired by code. Signed out there is no list to show, so the visitor is sent
 * to whichever first-run page they can act on: a phone signs in, so it gets
 * `Welcome`; a desktop browser gets the marketing page, which is where the
 * downloads are (the desktop app opens `/link` itself when it needs a browser).
 *
 * The server being unreachable is not the same as signed out: a phone that
 * already knows its computers keeps showing them, so the user sees "offline"
 * rather than being thrown back to sign-in by a flaky network.
 *
 * Both first-run cases are redirects rather than renders so the URL always
 * says which one you are on, and Back lands somewhere real.
 */
export function Home() {
  const devices = useDevices()
  const desktop = useIsDesktop()
  const account = useAccount()
  useAccountDesktops(account)

  if (account.status === 'signedIn') return <Devices devices={devices} />
  if (account.status === 'unreachable' && devices.length > 0) return <Devices devices={devices} />
  if (account.status === 'unknown') {
    return (
      <Screen compact>
        <InlineWait>Checking your account…</InlineWait>
      </Screen>
    )
  }
  return <Navigate to={desktop ? '/landing' : '/welcome'} replace />
}
