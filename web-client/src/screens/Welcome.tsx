import { useCallback, useEffect, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { GoogleSignInButton } from '../components/GoogleSignInButton'
import { Icon } from '../components/Icon'
import type { IconName } from '../components/Icon'
import { Screen, Spacer } from '../components/Screen'
import { safeNext } from '../lib/safeNext'
import { asAccountClient, useAccount } from '../session/useAccount'
import { useSessionClient } from '../session/useSession'
import styles from './pairing.module.css'

const POINTS: Array<{ icon: IconName; title: string; body: string }> = [
  {
    icon: 'shield',
    title: 'Video never touches our servers',
    body: 'Peer-to-peer, end-to-end encrypted by WebRTC.',
  },
  {
    icon: 'zap',
    title: 'Direct on the same Wi-Fi',
    body: 'ICE picks the local path automatically when there is one.',
  },
]

/**
 * First run, and the sign-in screen. Signing in with Google is how a phone
 * finds its computers: every desktop added to the same account shows up in
 * the list, with no code to type.
 *
 * `?next=` brings the user back to where sign-in interrupted them — the
 * desktop's link page, typically.
 */
export function Welcome() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next')) ?? '/'
  const client = asAccountClient(useSessionClient())
  const account = useAccount()
  const [nonce, setNonce] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  // A nonce is single-use, so each attempt asks for its own.
  useEffect(() => {
    if (!client) return
    let live = true
    setNonce(null)
    client.requestSignInNonce().then(
      (fresh) => live && setNonce(fresh),
      () => live && setError('Cannot reach RemoteHost right now. Check the connection and try again.'),
    )
    return () => {
      live = false
    }
  }, [client, attempt])

  const onCredential = useCallback(
    (idToken: string) => {
      if (!client) return
      setError(null)
      client.signInWithGoogle(idToken).then(
        () => navigate(next, { replace: true }),
        () => {
          setError('That sign-in was not accepted. Try again.')
          setAttempt((n) => n + 1)
        },
      )
    },
    [client, navigate, next],
  )

  if (account.status === 'signedIn' && client) return <Navigate to={next} replace />

  return (
    <Screen
      footer={
        <>
          {client ? (
            <GoogleSignInButton nonce={nonce} onCredential={onCredential} />
          ) : (
            <Button label="Continue" full onClick={() => navigate(next)} />
          )}
          <Button
            label="What is this?"
            variant="ghost"
            full
            onClick={() => navigate('/landing')}
          />
          <span className={styles.fine}>
            Sign in with the same Google account on your computer and your phone.
          </span>
        </>
      }
    >
      <Spacer />
      <div className={styles.hero}>
        <h1 className={styles.heroTitle}>
          Your desktop,
          <br />
          on this screen.
        </h1>
        <p className={styles.heroBody}>
          Sign in, then add your computer from the RemoteHost desktop app. Every device on your
          account can reach it — no codes to type.
        </p>
      </div>

      {error ? (
        <Banner tone="error" title="Not signed in">
          {error}
        </Banner>
      ) : null}

      <div className={styles.points}>
        {POINTS.map((point) => (
          <div key={point.title} className={styles.point}>
            <span className={styles.pointIcon}>
              <Icon name={point.icon} size={18} />
            </span>
            <span className={styles.pointText}>
              <span className={styles.pointTitle}>{point.title}</span>
              <span className={styles.pointBody}>{point.body}</span>
            </span>
          </div>
        ))}
      </div>
      <Spacer />
    </Screen>
  )
}
