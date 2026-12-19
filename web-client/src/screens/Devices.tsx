import { useNavigate } from 'react-router-dom'
import { Button } from '../components/Button'
import { DeviceRow } from '../components/DeviceRow'
import { EmptyState } from '../components/Feedback'
import { Icon } from '../components/Icon'
import { Screen, Spacer } from '../components/Screen'
import { cn } from '../lib/cn'
import { formatRelative } from '../lib/format'
import type { Device } from '../session/types'
import { useDevices } from '../store/devices'
import styles from './devices.module.css'

/* Presence is the server's to report, and there is no server answering yet, so
 * a stored device reads "offline" and the copy says when it last worked rather
 * than claiming to know it is asleep right now. */
function metaFor(device: Device): string {
  if (device.presence === 'online') {
    return device.transport === 'relayed' ? 'Online · via relay' : 'Online · same network'
  }
  if (device.lastConnectedAt === null) return 'Not connected yet'
  return `Last connected ${formatRelative(device.lastConnectedAt)}`
}

/**
 * The home screen. `devices` is injectable so the dev gallery can show the
 * empty state and the fixtures without touching this phone's real storage.
 */
export function Devices({ devices }: { devices?: readonly Device[] }) {
  const navigate = useNavigate()
  const stored = useDevices()
  const list = devices ?? stored
  const empty = list.length === 0

  return (
    <Screen
      compact
      wide={!empty}
      footer={
        empty ? (
          <>
            <Button label="Add a computer" full onClick={() => navigate('/install')} />
            <Button
              label="Have a pairing code?"
              variant="ghost"
              full
              onClick={() => navigate('/pair/code')}
            />
          </>
        ) : undefined
      }
    >
      {/* The app's own bar. Shown even when the list is empty: settings and
       * the install guide are the only things a device with no computers can
       * usefully do. */}
      <header className={styles.appBar}>
        <span className={styles.brand}>
          <span className={styles.brandMark}>
            <Icon name="monitor" size={18} />
          </span>
          RemoteHost
        </span>
        <button
          type="button"
          className={styles.iconAction}
          aria-label="Settings"
          onClick={() => navigate('/settings')}
        >
          <Icon name="settings" size={18} />
          <span className={styles.iconActionLabel} aria-hidden>
            Settings
          </span>
        </button>
      </header>

      <div className={cn(styles.header, 'rise')}>
        <h1 className={styles.title}>Your computers</h1>
        {empty ? null : (
          <Button
            label="Add another computer"
            icon="plus"
            variant="secondary"
            onClick={() => navigate('/install')}
          />
        )}
      </div>

      {empty ? (
        <>
          <Spacer />
          <EmptyState icon="monitor" title="No computers yet">
            Install RemoteHost on a Mac or PC and sign in there with this same Google account. It shows up here on its own.
          </EmptyState>
          <Spacer />
        </>
      ) : (
        <>
          <div className={cn(styles.list, 'rise')}>
            {list.map((device) => (
              <DeviceRow
                key={device.id}
                name={device.name}
                meta={metaFor(device)}
                presence={device.presence}
                onClick={() => navigate(`/device/${device.id}`)}
                onStart={() => navigate(`/session/${device.id}`)}
              />
            ))}
          </div>
          {/* The other way to get a computer onto this list. */}
          <aside className={cn(styles.side, 'rise')}>
            <span className={styles.sideIcon}>
              <Icon name="keyboard" size={22} />
            </span>
            <div className={styles.sideText}>
              <h2 className={styles.sideTitle}>Have a code?</h2>
              <p className={styles.note}>
                Type the eight characters shown in RemoteHost on the computer. A code works once
                and lasts five minutes.
              </p>
            </div>
            <Button
              label="Enter a pairing code"
              variant="secondary"
              onClick={() => navigate('/pair/code')}
            />
          </aside>
        </>
      )}
    </Screen>
  )
}
