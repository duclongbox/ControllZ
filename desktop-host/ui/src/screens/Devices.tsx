import { useEffect, useState } from 'react'
import type { HostState } from '../bridge'
import { Button, Section, StatusDot } from '../components'
import { formatLastSeen } from '../format'
import { Icon } from '../Icon'
import { type Send, useNow } from '../useHost'

/** Every device in the account, with the one control that matters: Remove. */
export function Devices({ state, send }: { state: HostState; send: Send }) {
  const now = useNow()
  // Removing a device signs it out for good, so it takes a second press.
  const [confirming, setConfirming] = useState<string | null>(null)

  useEffect(() => {
    send({ type: 'refreshDevices' })
  }, [send])

  return (
    <div className="screen">
      <header className="page-head">
        <h1>Devices</h1>
        <p>Everything signed in to your account. Remove a device you have lost and it can no longer connect.</p>
      </header>

      {state.devices.length === 0 ? (
        <p className="fine">No devices yet.</p>
      ) : (
        <Section>
          {state.devices.map((device) => (
            <div className="row" key={device.deviceId}>
              <span className="chip chip-device">
                <Icon name={device.deviceType === 'phone' ? 'phone' : 'monitor'} size={16} />
                <StatusDot tone={device.online ? 'live' : 'offline'} />
              </span>
              <div className="row-text">
                <span className="row-title">{device.displayName}</span>
                <span className="row-detail">
                  {device.thisDevice
                    ? 'This computer'
                    : device.online
                      ? 'Online'
                      : formatLastSeen(device.lastSeenAt, now)}
                </span>
              </div>
              {device.thisDevice ? null : (
                <div className="row-trailing">
                  {confirming === device.deviceId ? (
                    <>
                      <Button variant="ghost" label="Cancel" onClick={() => setConfirming(null)} />
                      <Button
                        variant="danger"
                        label={`Remove ${device.displayName}`}
                        onClick={() => {
                          setConfirming(null)
                          send({ type: 'removeDevice', deviceId: device.deviceId })
                        }}
                      />
                    </>
                  ) : (
                    <Button variant="secondary" label="Remove" onClick={() => setConfirming(device.deviceId)} />
                  )}
                </div>
              )}
            </div>
          ))}
        </Section>
      )}
    </div>
  )
}
