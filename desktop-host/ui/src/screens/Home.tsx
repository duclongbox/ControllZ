import { useState } from 'react'
import type { HostState } from '../bridge'
import { Banner, Button, Card, Hero, LinkPanel, Tile, Tiles, type Tone } from '../components'
import { formatDuration, pairCodeUrl, secondsSince, secondsUntil } from '../format'
import { Icon } from '../Icon'
import { QrCode } from '../QrCode'
import { type Send, useNow } from '../useHost'

const phaseLabel: Record<HostState['phase'], { tone: Tone; title: string; detail: string }> = {
  online: { tone: 'live', title: 'Ready', detail: 'Your other devices can connect to this computer.' },
  connecting: { tone: 'connecting', title: 'Connecting…', detail: 'Reaching the server.' },
  offline: { tone: 'offline', title: 'Offline', detail: 'Cannot reach the server. Trying again…' },
}

/** A pairing code lasts five minutes (shared/schemas/pairCodeIssued). */
const PAIR_CODE_SECONDS = 300

/** The main screen: a live session if there is one, otherwise readiness. */
export function Home({ state, send }: { state: HostState; send: Send }) {
  const [pairing, setPairing] = useState(false)
  if (state.session) return <SessionActive state={state} send={send} />
  if (pairing) return <PairingCode state={state} send={send} onBack={() => setPairing(false)} />

  const status = phaseLabel[state.phase]
  const others = state.devices.filter((d) => !d.thisDevice).length
  const account = state.account?.email ?? state.account?.displayName ?? 'your account'

  return (
    <div className="screen">
      <Hero tone={status.tone} title={status.title}>
        <p>{status.detail}</p>
      </Hero>

      {state.lastError ? <Banner tone="error">{state.lastError}</Banner> : null}

      <LinkPanel
        flowing={false}
        caption="No one is connected"
        left={{ icon: 'monitor', title: state.displayName, detail: 'This computer' }}
        right={{
          icon: 'devices',
          title: others === 0 ? 'No other devices yet' : others === 1 ? '1 other device' : `${others} other devices`,
          detail: 'In your account',
        }}
      />

      <div className="cards">
        <Card title="Open it from one of your devices">
          <p>
            Go to the address below in a browser on another computer, a tablet or a phone, and sign in as{' '}
            <span className="nowrap">{account}.</span>
          </p>
          <span className="address">{state.platform.webUrl}</span>
        </Card>
        <Card
          title="A device that isn't signed in?"
          action={<Button icon="qr" label="Pair with a code instead" onClick={() => setPairing(true)} />}
        >
          <p>Show a one-time code here and type it on the other device. It works once and lasts five minutes.</p>
        </Card>
      </div>

      <p className="fine">
        Closing this window keeps Remote Host running. Quit from its {state.platform.os === 'mac' ? 'menu bar' : 'tray'}{' '}
        icon.
      </p>
    </div>
  )
}

function SessionActive({ state, send }: { state: HostState; send: Send }) {
  const now = useNow()
  const session = state.session!
  const who = session.peerDisplayName ?? 'Another device'

  return (
    <div className="screen">
      <Hero
        tone={session.connected ? 'sharing' : 'connecting'}
        kicker={session.connected ? 'Live' : undefined}
        title={session.connected ? 'Sharing this screen' : 'Starting a session…'}
        aside={<Button variant="danger" icon="stop" label="Stop sharing" onClick={() => send({ type: 'stopSession' })} />}
      >
        <p>
          {who} {session.connected ? 'is viewing this computer.' : 'is connecting.'}
        </p>
      </Hero>

      <LinkPanel
        flowing={session.connected}
        caption="Connecting"
        left={{ icon: 'monitor', title: state.displayName, detail: 'This computer' }}
        right={{ icon: 'laptop', title: who, detail: session.connected ? 'Connected' : 'Connecting' }}
      />

      <Tiles>
        <Tile
          label="Connected for"
          value={
            <span className="timer" aria-label="Duration">
              {formatDuration(secondsSince(session.startedAt, now))}
            </span>
          }
        />
        {session.connected ? (
          <>
            <Tile label="Picture" value={`${session.width} × ${session.height}`} />
            <Tile
              label="Sound"
              value={
                session.audio ? (
                  <span className="sound">
                    On
                    <span className="eq" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                      <span />
                      <span />
                    </span>
                  </span>
                ) : (
                  'Not available'
                )
              }
            />
            <Tile
              label="Control"
              value={session.input ? 'Can click and type' : 'View only'}
              hint={session.input ? undefined : 'Accessibility is not allowed for Remote Host.'}
            />
          </>
        ) : null}
      </Tiles>
    </div>
  )
}

function PairingCode({ state, send, onBack }: { state: HostState; send: Send; onBack: () => void }) {
  const now = useNow()
  const pair = state.pairCode
  const left = pair ? secondsUntil(pair.expiresAt, now) : 0
  const share = Math.max(0, Math.min(1, left / PAIR_CODE_SECONDS))

  return (
    <div className="screen">
      <header className="page-head">
        <button type="button" className="back" onClick={onBack}>
          <Icon name="back" size={14} />
          Back
        </button>
        <h1>Pair with a code</h1>
        <p>For a device that is not signed in to your account.</p>
      </header>

      <div className="pair">
        <section className="pair-main">
          {pair && left > 0 ? (
            <>
              <span className="kicker kicker-quiet">Type this on the other device</span>
              {/* Keyed by the code so a new one deals its characters in again. */}
              <output className="code" aria-label="Pairing code" key={pair.code}>
                {[...pair.code.slice(0, 4)].map((c, i) => (
                  <span key={`a${i}`} className="code-char" style={{ animationDelay: `${i * 60}ms` }}>
                    {c}
                  </span>
                ))}
                <span className="code-dash">-</span>
                {[...pair.code.slice(4)].map((c, i) => (
                  <span key={`b${i}`} className="code-char" style={{ animationDelay: `${(i + 4) * 60}ms` }}>
                    {c}
                  </span>
                ))}
              </output>
              <div className="expiry">
                <span className="expiry-track" aria-hidden="true">
                  <span className="expiry-bar" style={{ width: `${share * 100}%` }} />
                </span>
                <span className="expiry-text">
                  <span>Works once</span>
                  <span>Expires in {formatDuration(left)}</span>
                </span>
              </div>
            </>
          ) : (
            <Banner tone="info">
              {state.phase === 'online' ? 'Getting a new code…' : 'A code appears once this computer is online.'}
            </Banner>
          )}
          <div className="pair-actions">
            <Button
              variant="secondary"
              icon="refresh"
              label="New code"
              disabled={state.phase !== 'online'}
              onClick={() => send({ type: 'newPairCode' })}
            />
          </div>
        </section>

        <section className="pair-side">
          <h2 className="card-title">On the other device</h2>
          <ol className="pair-steps">
            <li>
              Open <span className="address-inline">{state.platform.webUrl}</span> in a browser.
            </li>
            <li>Choose the pairing code option and type the eight characters.</li>
            <li>Or scan this with a phone's camera.</li>
          </ol>
          {pair && left > 0 ? (
            <div className="qr-card">
              <QrCode value={pairCodeUrl(state.platform.webUrl, pair.code)} label="Pairing QR code" size={108} />
            </div>
          ) : null}
          <span className="waiting">
            <span className="waiting-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            Waiting for the other device
          </span>
        </section>
      </div>
    </div>
  )
}
