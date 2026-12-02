import { useState } from 'react'
import type { HostState } from '../bridge'
import { Button, Row, Section, Toggle } from '../components'
import type { Send } from '../useHost'

export function Settings({ state, send }: { state: HostState; send: Send }) {
  const { platform, account } = state
  const [confirmSignOut, setConfirmSignOut] = useState(false)

  return (
    <div className="screen">
      <header className="page-head">
        <h1>Settings</h1>
      </header>

      <Section title="General">
        <Row
          icon="power"
          title="Start at login"
          detail={
            platform.startAtLoginSupported
              ? 'Keep this computer reachable after a restart'
              : 'Not available in this build'
          }
          trailing={
            <Toggle
              label="Start at login"
              checked={platform.startAtLogin}
              disabled={!platform.startAtLoginSupported}
              onChange={(on) => send({ type: 'setStartAtLogin', on })}
            />
          }
        />
      </Section>

      {platform.os === 'mac' ? (
        <Section title="Permissions">
          <Row
            icon="monitor"
            title="Screen Recording"
            detail={platform.screenRecording === false ? 'Not allowed' : 'Allowed'}
            trailing={
              <Button
                variant="secondary"
                label="Open"
                onClick={() => send({ type: 'openScreenRecordingSettings' })}
              />
            }
          />
          <Row
            icon="pointer"
            title="Accessibility"
            detail={platform.accessibility ? 'Allowed' : 'Not allowed — other devices can view but not control'}
            trailing={
              <Button
                variant="secondary"
                label="Open"
                onClick={() => send({ type: 'openAccessibilitySettings' })}
              />
            }
          />
        </Section>
      ) : null}

      <Section title="Account">
        <Row icon="user" title={account?.displayName ?? 'Signed in'} detail={account?.email ?? undefined} />
        <Row
          icon="logout"
          title="Sign out"
          detail="Removes this computer from your account"
          trailing={
            confirmSignOut ? (
              <>
                <Button variant="ghost" label="Cancel" onClick={() => setConfirmSignOut(false)} />
                <Button variant="danger" label="Sign out now" onClick={() => send({ type: 'signOut' })} />
              </>
            ) : (
              <Button variant="secondary" label="Sign out" onClick={() => setConfirmSignOut(true)} />
            )
          }
        />
      </Section>

      <Section title="About">
        <Row icon="info" title="Version" detail={platform.version} />
        <Row icon="server" title="Server" detail={platform.signalingUrl} />
        <Row
          icon="power"
          title="Quit Remote Host"
          detail="Other devices cannot connect until it is opened again"
          trailing={<Button variant="secondary" label="Quit" onClick={() => send({ type: 'quit' })} />}
        />
      </Section>
    </div>
  )
}
