import { useState } from 'react'
import type { HostState } from '../bridge'
import { Banner, Button, Hero } from '../components'
import type { Send } from '../useHost'

/**
 * A computer that is in no account yet. Signing in happens in the browser —
 * the app holds no password and runs no OAuth — and the server tells the
 * host when it is done, at which point this screen is simply replaced.
 */
export function SignIn({ state, send }: { state: HostState; send: Send }) {
  const [opened, setOpened] = useState(false)
  const online = state.phase === 'online'

  return (
    <div className="split">
      <div className="split-main">
        <span className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true" />
          Remote Host
        </span>
        <Hero tone={online ? 'connecting' : 'offline'} title="Sign in to finish setup">
          <p>
            Add <strong>{state.displayName}</strong> to your account, then open Remote Host on any other device with the
            same account to control it.
          </p>
        </Hero>

        {state.lastError ? <Banner tone="error">{state.lastError}</Banner> : null}

        {online ? null : (
          <Banner tone="info">
            {state.phase === 'connecting' ? 'Connecting to the server…' : 'Cannot reach the server. Trying again…'}
          </Banner>
        )}

        <div className="split-actions">
          <Button
            icon="link"
            label={opened ? 'Open the browser again' : 'Sign in with your browser'}
            disabled={!online || !state.link}
            onClick={() => {
              setOpened(true)
              send({ type: 'openLink' })
            }}
          />
          <Button
            variant="ghost"
            label="Get a new sign-in link"
            disabled={!online}
            onClick={() => send({ type: 'newLink' })}
          />
        </div>

        {opened && online ? (
          <span className="waiting">
            <span className="spinner" aria-hidden="true" />
            Finish signing in in your browser. This window updates by itself.
          </span>
        ) : null}
        <p className="fine">Sign-in links work once and expire after ten minutes.</p>
      </div>

      <aside className="split-side">
        <span className="kicker kicker-quiet">What happens</span>
        <ol className="timeline">
          <li className={opened ? undefined : 'timeline-now'}>
            <span className="timeline-title">Your browser opens</span>
            <span className="row-detail">With a link made for this computer only.</span>
          </li>
          <li className={opened ? 'timeline-now' : undefined}>
            <span className="timeline-title">You sign in with Google</span>
            <span className="row-detail">The same account you use on your other devices.</span>
          </li>
          <li>
            <span className="timeline-title">This window updates</span>
            <span className="row-detail">{state.displayName} is ready to open from anywhere.</span>
          </li>
        </ol>
      </aside>
    </div>
  )
}
