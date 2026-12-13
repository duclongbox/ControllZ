import { useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { InlineWait } from '../components/Feedback'
import { NavBar, Screen, ScreenTitle } from '../components/Screen'
import { asAccountClient, useAccount } from '../session/useAccount'
import { useSessionClient } from '../session/useSession'
import type { LinkRequestDetails } from '../session/wsClient'
import { rememberDevice } from '../store/devices'
import styles from './pairing.module.css'

type Phase =
  | { kind: 'loading' }
  | { kind: 'confirm'; details: LinkRequestDetails }
  | { kind: 'adding'; details: LinkRequestDetails }
  | { kind: 'added'; name: string }
  | { kind: 'invalid' }

/**
 * `/link?req=<token>` — where the desktop app sends the user to add that
 * computer to their account. The desktop opens this URL itself, in the
 * system browser; the token in it is the only proof that the person
 * approving is sitting at that computer.
 *
 * It always asks before adding. Being talked into opening a link and pressing
 * a button is exactly how remote-control scams work, so the screen says what
 * is about to happen, to whose account, and that only the owner should agree.
 */
export function LinkDesktop() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = params.get('req') ?? ''
  const client = asAccountClient(useSessionClient())
  const account = useAccount()
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const signedIn = account.status === 'signedIn'

  useEffect(() => {
    if (!client || !signedIn) return
    if (!token) {
      setPhase({ kind: 'invalid' })
      return
    }
    let live = true
    client.lookupLinkRequest(token).then(
      (details) => live && setPhase({ kind: 'confirm', details }),
      () => live && setPhase({ kind: 'invalid' }),
    )
    return () => {
      live = false
    }
  }, [client, signedIn, token])

  if (account.status === 'signedOut') {
    const here = `/link?req=${encodeURIComponent(token)}`
    return <Navigate to={`/welcome?next=${encodeURIComponent(here)}`} replace />
  }

  function approve(details: LinkRequestDetails) {
    if (!client) return
    setPhase({ kind: 'adding', details })
    client.approveLinkRequest(token).then(
      (desktop) => {
        rememberDevice(desktop.deviceId, desktop.displayName)
        setPhase({ kind: 'added', name: desktop.displayName })
      },
      () => setPhase({ kind: 'invalid' }),
    )
  }

  const who = account.status === 'signedIn' ? account.account : null
  const owner = who ? (who.email ? `${who.displayName} (${who.email})` : who.displayName) : ''

  if (phase.kind === 'added') {
    return (
      <Screen
        compact
        footer={<Button label="Open my computers" full onClick={() => navigate('/', { replace: true })} />}
      >
        <NavBar title="Add a computer" onBack={() => navigate('/')} />
        <ScreenTitle small title={`${phase.name} is on your account`} />
        <Banner tone="success" title="Added">
          Every device signed in as {owner} can now connect to it. You can close this tab — the
          desktop app has already noticed.
        </Banner>
      </Screen>
    )
  }

  if (phase.kind === 'invalid') {
    return (
      <Screen
        compact
        footer={<Button label="Back to my computers" variant="secondary" full onClick={() => navigate('/')} />}
      >
        <NavBar title="Add a computer" onBack={() => navigate('/')} />
        <ScreenTitle small title="This link has expired" />
        <Banner tone="error" title="Link expired or already used">
          Links from the desktop app work once and last ten minutes. Open a fresh one from the
          desktop app on that computer.
        </Banner>
      </Screen>
    )
  }

  if (phase.kind === 'loading' || account.status !== 'signedIn') {
    return (
      <Screen compact>
        <NavBar title="Add a computer" onBack={() => navigate('/')} />
        <InlineWait>Checking the link…</InlineWait>
      </Screen>
    )
  }

  const { details } = phase
  return (
    <Screen
      compact
      footer={
        <>
          <Button
            label={phase.kind === 'adding' ? 'Adding…' : `Add ${details.desktopDisplayName}`}
            full
            disabled={phase.kind === 'adding'}
            onClick={() => approve(details)}
          />
          <Button label="Cancel" variant="ghost" full onClick={() => navigate('/', { replace: true })} />
        </>
      }
    >
      <NavBar title="Add a computer" onBack={() => navigate('/')} />
      <ScreenTitle
        small
        title={`Add ${details.desktopDisplayName} to your account?`}
        subtitle={`Signed in as ${owner}. Every device on this account will be able to see and control this computer.`}
      />
      <Banner tone="warn" title="Only if it is your computer">
        Continue only if you opened this link yourself from the RemoteHost app on this computer.
        If someone asked you to open it — on a call, by message, “from support” — press Cancel.
      </Banner>
      <span className={styles.fine}>This link expires at {formatTime(details.expiresAt)}.</span>
    </Screen>
  )
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? 'soon'
    : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
