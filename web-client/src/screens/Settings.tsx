import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../components/Button'
import { ConfirmDialog } from '../components/Dialog'
import { ListGroup, ListRow } from '../components/List'
import { NavBar, Overline, Screen } from '../components/Screen'
import { Toggle } from '../components/Toggle'
import type { AccountDevice } from '../protocol/types'
import { asAccountClient, useAccount } from '../session/useAccount'
import { useSessionClient } from '../session/useSession'
import { getPhoneDeviceId } from '../session/wsClient'
import { forgetAccountDesktops } from '../store/devices'
import type { ShortcutModifiers } from '../session/types'
import { HIDE_DELAYS, setPref, usePrefs } from '../store/prefs'
import styles from './devices.module.css'

/** "c1f2a3b4-…-b2c3d4e5f607" → "c1f2a3b4…f607", which is enough to match a log. */
function shortId(id: string | null): string {
  if (!id) return 'Not registered yet'
  return id.length <= 13 ? id : `${id.slice(0, 8)}…${id.slice(-4)}`
}

/* The desktop maps every key by position, so Command on a Mac keyboard lands
 * on a Windows desktop as the Windows key. Swapping it with Ctrl is what makes
 * ⌘C copy over there; the phone decides, from the OS the desktop reports. */
const SHORTCUT_OPTIONS: Array<{ value: ShortcutModifiers; label: string; sub: string }> = [
  { value: 'auto', label: 'Match the computer', sub: 'Swap ⌘ and Ctrl when only one side is a Mac' },
  { value: 'swap', label: 'Always swap ⌘ and Ctrl', sub: 'Whatever the computer reports' },
  { value: 'off', label: 'Never swap', sub: 'Every key goes by its position' },
]

function deviceSub(device: AccountDevice): string {
  const kind = device.deviceType === 'desktop' ? 'Computer' : 'Phone or browser'
  if (device.thisDevice) return `${kind} · this device`
  return `${kind} · ${device.online ? 'online' : 'offline'}`
}

/**
 * Who this device is signed in as, every device on the account, and the two
 * ways out: removing another device (the lost-phone case — its access ends
 * immediately, mid-session included) and signing this one out.
 */
function AccountSection() {
  const navigate = useNavigate()
  const client = asAccountClient(useSessionClient())
  const account = useAccount()
  const [devices, setDevices] = useState<AccountDevice[] | null>(null)
  const [removing, setRemoving] = useState<AccountDevice | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [failed, setFailed] = useState(false)
  const signedIn = account.status === 'signedIn'

  useEffect(() => {
    if (!client || !signedIn) return
    let live = true
    client.listAccountDevices().then(
      (list) => live && setDevices(list),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [client, signedIn])

  if (!client) return null
  if (!signedIn) {
    return (
      <div className={styles.section}>
        <Overline>Account</Overline>
        <ListGroup>
          <ListRow label="Not signed in" onClick={() => navigate('/welcome')} value="Sign in" />
        </ListGroup>
      </div>
    )
  }

  const { account: who } = account
  return (
    <div className={styles.section}>
      <Overline>Account</Overline>
      <ListGroup>
        <ListRow label={who.displayName} sub={who.email ?? 'Google account'} />
      </ListGroup>

      <Overline>Devices on this account</Overline>
      <ListGroup>
        {devices === null ? (
          <ListRow label={failed ? 'Could not load devices' : 'Loading…'} />
        ) : (
          devices.map((device) => (
            <ListRow
              key={device.deviceId}
              label={device.displayName}
              sub={deviceSub(device)}
              trailing={
                device.thisDevice ? undefined : (
                  <Button
                    label="Remove"
                    variant="ghost"
                    onClick={() => setRemoving(device)}
                  />
                )
              }
            />
          ))
        )}
      </ListGroup>
      <span className={styles.note}>
        Removing a device ends its access right away, including a session in progress. Use it for a
        lost or sold phone.
      </span>

      <ListGroup>
        <ListRow label="Sign out of this device" danger onClick={() => setSigningOut(true)} />
      </ListGroup>

      {removing ? (
        <ConfirmDialog
          title={`Remove ${removing.displayName}?`}
          confirmLabel="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const target = removing
            setRemoving(null)
            client.removeDevice(target.deviceId).then(
              () => setDevices((list) => list?.filter((d) => d.deviceId !== target.deviceId) ?? null),
              () => setFailed(true),
            )
          }}
        >
          It will have to sign in again to reach any computer on this account.
        </ConfirmDialog>
      ) : null}

      {signingOut ? (
        <ConfirmDialog
          title="Sign out of this device?"
          confirmLabel="Sign out"
          onCancel={() => setSigningOut(false)}
          onConfirm={() => {
            setSigningOut(false)
            const self = devices?.find((d) => d.thisDevice)?.deviceId ?? getPhoneDeviceId()
            if (!self) return
            void client.removeDevice(self).then(() => {
              forgetAccountDesktops()
              navigate('/welcome', { replace: true })
            })
          }}
        >
          Your computers stay on the account. Sign in again to reach them from here.
        </ConfirmDialog>
      ) : null}
    </div>
  )
}

export function Settings() {
  const navigate = useNavigate()
  const prefs = usePrefs()
  const [pickingDelay, setPickingDelay] = useState(false)
  const [pickingShortcuts, setPickingShortcuts] = useState(false)

  const delayLabel =
    HIDE_DELAYS.find((option) => option.value === prefs.hideChromeAfterMs)?.label ?? '3 seconds'
  const shortcutLabel =
    SHORTCUT_OPTIONS.find((option) => option.value === prefs.shortcutModifiers)?.label ??
    SHORTCUT_OPTIONS[0].label

  return (
    <Screen compact>
      <NavBar title="Settings" onBack={() => navigate(-1)} />

      <AccountSection />

      <div className={styles.section}>
        <Overline>During a session</Overline>
        <ListGroup>
          <ListRow
            label="Keep the screen awake"
            sub="Screen Wake Lock, re-acquired on focus"
            trailing={
              <Toggle
                on={prefs.wakeLock}
                onChange={(on) => setPref('wakeLock', on)}
                label="Keep the screen awake"
              />
            }
          />
          <ListRow
            label="Show stats overlay"
            sub="Opens with the session instead of on demand"
            trailing={
              <Toggle
                on={prefs.showStats}
                onChange={(on) => setPref('showStats', on)}
                label="Show stats overlay"
              />
            }
          />
          <ListRow
            label="Sound"
            sub="Play what the computer is playing"
            trailing={
              <Toggle on={prefs.sound} onChange={(on) => setPref('sound', on)} label="Sound" />
            }
          />
          <ListRow
            label="Haptics on tap"
            trailing={
              <Toggle
                on={prefs.haptics}
                onChange={(on) => setPref('haptics', on)}
                label="Haptics on tap"
              />
            }
          />
          <ListRow
            label="Hide controls after"
            value={delayLabel}
            onClick={() => setPickingDelay((open) => !open)}
          />
        </ListGroup>

        {pickingDelay ? (
          <ListGroup>
            {HIDE_DELAYS.map((option) => (
              <ListRow
                key={option.value}
                label={option.label}
                selected={option.value === prefs.hideChromeAfterMs}
                onClick={() => {
                  setPref('hideChromeAfterMs', option.value)
                  setPickingDelay(false)
                }}
              />
            ))}
          </ListGroup>
        ) : null}
      </div>

      <div className={styles.section}>
        <Overline>Keyboard</Overline>
        <ListGroup>
          <ListRow
            label="Shortcut keys"
            value={shortcutLabel}
            onClick={() => setPickingShortcuts((open) => !open)}
          />
        </ListGroup>

        {pickingShortcuts ? (
          <ListGroup>
            {SHORTCUT_OPTIONS.map((option) => (
              <ListRow
                key={option.value}
                label={option.label}
                sub={option.sub}
                selected={option.value === prefs.shortcutModifiers}
                onClick={() => {
                  setPref('shortcutModifiers', option.value)
                  setPickingShortcuts(false)
                }}
              />
            ))}
          </ListGroup>
        ) : null}
        <span className={styles.note}>
          Ctrl+W, Ctrl+T and other shortcuts the browser reserves never reach the computer. Use the
          on-screen modifier keys for those.
        </span>
      </div>

      <div className={styles.section}>
        <Overline>Quality</Overline>
        {/* Read-only on purpose. Both of these are instructions to the desktop
         * encoder, and there is no message for either yet — a switch that
         * stored a preference nothing can honour would be a lie. */}
        <ListGroup>
          <ListRow label="Default priority" value="Automatic" />
          <ListRow label="Cap on cellular" value="Not enforced yet" />
        </ListGroup>
        <span className={styles.note}>
          The quality ladder is driven by the computer. These become adjustable when the desktop app
          accepts a priority.
        </span>
      </div>

      <div className={styles.section}>
        <Overline>Help</Overline>
        <ListGroup>
          <ListRow label="Install the desktop app" onClick={() => navigate('/install')} />
          <ListRow label="How it works" onClick={() => navigate('/landing')} />
          <ListRow label="Privacy" onClick={() => navigate('/privacy')} />
          <ListRow label="Security" onClick={() => navigate('/security')} />
        </ListGroup>
      </div>

      <div className={styles.section}>
        <Overline>About</Overline>
        <ListGroup>
          <ListRow label="Version" value={__APP_VERSION__} />
          <ListRow label="This phone" value={shortId(getPhoneDeviceId())} />
        </ListGroup>
      </div>
    </Screen>
  )
}
