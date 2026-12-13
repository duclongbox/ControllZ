import { useEffect } from 'react'
import type { HostPlatform } from '../bridge'
import { Button, Hero } from '../components'
import { Icon, type IconName } from '../Icon'
import type { Send } from '../useHost'

function Step({
  n,
  icon,
  title,
  body,
  done,
  onAllow,
}: {
  n: number
  icon: IconName
  title: string
  body: string
  done: boolean
  onAllow: () => void
}) {
  return (
    <div className={`step${done ? ' step-done' : ''}`}>
      <span className="step-num">{done ? '✓' : n}</span>
      <div className="step-text">
        <span className="step-title">
          <Icon name={icon} size={15} />
          {title}
        </span>
        <span className="row-detail">{done ? 'Allowed' : body}</span>
      </div>
      {done ? null : <Button variant="secondary" label="Allow" onClick={onAllow} />}
    </div>
  )
}

/**
 * macOS setup. Screen Recording is what makes sharing possible at all;
 * Accessibility is what lets the other device click and type. Neither grant
 * is reported to the app when it happens, so this screen asks again on a
 * timer for as long as it is showing.
 */
export function Permissions({
  platform,
  send,
  onContinue,
}: {
  platform: HostPlatform
  send: Send
  onContinue: () => void
}) {
  useEffect(() => {
    const id = setInterval(() => send({ type: 'getState' }), 1500)
    return () => clearInterval(id)
  }, [send])

  const recording = platform.screenRecording !== false
  const control = platform.accessibility

  return (
    <div className="screen">
      <Hero tone={recording && control ? 'live' : 'connecting'} title="Allow Remote Host to share this Mac">
        <p>macOS asks you to approve each of these in System Settings. You only do this once.</p>
      </Hero>

      <div className="steps">
        <Step
          n={1}
          icon="monitor"
          title="Screen Recording"
          body="Needed to show this screen on your other devices"
          done={recording}
          onAllow={() => {
            // The first call makes macOS show its own prompt and add the app
            // to the list; after that only Settings can change it.
            send({ type: 'requestScreenRecording' })
            send({ type: 'openScreenRecordingSettings' })
          }}
        />
        <Step
          n={2}
          icon="pointer"
          title="Accessibility"
          body="Needed for your other devices to click and type"
          done={control}
          onAllow={() => {
            send({ type: 'requestAccessibility' })
            send({ type: 'openAccessibilitySettings' })
          }}
        />
      </div>

      {recording ? null : (
        <p className="fine">
          After you turn on Screen Recording, macOS may ask to quit and reopen Remote Host. That is expected.
        </p>
      )}

      <div className="footer">
        <Button
          full
          variant={recording && control ? 'primary' : 'ghost'}
          label={recording && control ? 'Continue' : 'Skip for now'}
          onClick={onContinue}
        />
      </div>
    </div>
  )
}
