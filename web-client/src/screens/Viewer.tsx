import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Banner } from '../components/Banner'
import { ListGroup, ListRow } from '../components/List'
import { SegmentedControl } from '../components/Segment'
import type { ConnectionStatus } from '../components/StatusPill'
import { useAutoHide, useWakeLock } from '../lib/hooks'
import type { NormalisedPoint } from '../lib/normalise'
import { formatResolution } from '../lib/format'
import { useSession, useSessionClient } from '../session/useSession'
import { getDevice, markConnected } from '../store/devices'
import { setPref, usePrefs } from '../store/prefs'
import type { PointerMode, QualityPriority, SessionState } from '../session/types'
import { atRevealEdge, REVEAL_DWELL_MS } from '../viewer/chromeReveal'
import { isFullscreen, toggleFullscreen, useFullscreen } from '../viewer/fullscreen'
import { ALTGR_WINDOW_MS, KeyboardControl, detectPlatform, isModifier } from '../viewer/keyboardControl'
import type { ClientPlatform } from '../viewer/keyboardControl'
import {
  browserShortcutModifiers,
  escapedToBrowser,
  reservedShortcutLabels,
  shouldSwapModifiers,
  translateIntent,
} from '../viewer/shortcutTranslation'
import { PointerControl } from '../viewer/pointerControl'
import type { StagePointerSample, StageWheelSample } from '../viewer/pointerControl'
import { VideoStage } from '../viewer/VideoStage'
import type { VideoStageHandle } from '../viewer/VideoStage'
import { SoftKeyboard } from '../viewer/SoftKeyboard'
import type { SoftKeyboardHandle } from '../viewer/SoftKeyboard'
import { composerKeepsKey, prefersSoftKeyboard } from '../viewer/textComposer'
import type { ComposerIntent } from '../viewer/textComposer'
import {
  FloatingControl,
  MenuButton,
  MenuScrim,
  SoundPrompt,
  ViewerBanner,
  ViewerBottomBar,
  ViewerTopBar,
} from '../viewer/chrome'
import type { ViewerAction } from '../viewer/chrome'
import {
  CursorPuck,
  ModifierBar,
  PanelFootNote,
  PanelSection,
  ReconnectOverlay,
  SidePanel,
  StatsOverlay,
} from '../viewer/panels'
import { Connecting } from './Connecting'
import { ConnectRejected } from './ConnectRejected'
import { SessionEnded } from './SessionEnded'
import styles from './Viewer.module.css'

/* Fullscreen and sound are toggles, not overlays: they flip a state and
 * nothing opens. */
type Overlay = Exclude<ViewerAction, 'fullscreen' | 'sound'> | null

/**
 * Whether an overlay takes the stage away from the user. The side panels do:
 * they dim the frame and are the thing being worked. The stats card, the
 * pointer-mode control and the modifier bar are furniture *around* the frame —
 * a readout you check while you work, keys you tap between keystrokes — and
 * the desktop stays live underneath them. Only a covering overlay suspends
 * pointer input, and only a covering overlay holds the chrome open: holding it
 * for a readout would park the bars over the remote menu bar and taskbar for
 * as long as the readout was up.
 */
function coversStage(overlay: Overlay): boolean {
  return overlay === 'quality' || overlay === 'monitor'
}

/**
 * What the viewer has to say about the physical keyboard. `reserved` is the
 * once-a-session heads-up that some chords never leave the browser; `escaped`
 * is the after-the-fact note that one just did.
 */
type KeyNotice = 'reserved' | 'escaped' | null

/** How long a keyboard notice stays up on its own. */
const KEY_NOTICE_MS = 8000

/** A text field of our own, which keeps its keystrokes. */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
}

const QUALITY_OPTIONS: Array<{ value: QualityPriority; label: string; sub: string }> = [
  { value: 'auto', label: 'Automatic', sub: 'Adapts to the link, 1 s loop' },
  { value: 'smooth', label: 'Smooth', sub: 'Hold frame rate, drop resolution first' },
  { value: 'sharp', label: 'Sharp', sub: 'Hold resolution, allow frame drops' },
]

function statusFor(state: SessionState): { status: ConnectionStatus; label: string } {
  if (state.phase === 'reconnecting') return { status: 'connecting', label: 'Reconnecting' }
  if (state.transport === 'relayed') return { status: 'relayed', label: 'Relayed' }
  if (state.quality === 'degraded') return { status: 'degraded', label: 'Degraded' }
  return { status: 'live', label: 'Live' }
}

export function Viewer() {
  const { deviceId = '' } = useParams()
  const navigate = useNavigate()
  const client = useSessionClient()
  const state = useSession()
  const prefs = usePrefs()

  /* The session client never learns a name — the wire carries device ids and
   * nothing else — so every screen under here would otherwise say "Computer".
   * The name the user gave it is in this phone's own device list. */
  const deviceName = state.device?.name ?? getDevice(deviceId)?.name ?? 'Your computer'

  // Both of these open at the user's stored preference and are then theirs to
  // change for the rest of the session; the panel writes the change back, so
  // the next session starts where this one ended.
  const [overlay, setOverlay] = useState<Overlay>(prefs.showStats ? 'stats' : null)
  const [pointerMode, setPointerMode] = useState<PointerMode>(prefs.pointerMode)
  // Game mode with a mouse: whether the stage holds it under Pointer Lock.
  // Until it does, a hint says the next click takes it.
  const [mouseLocked, setMouseLocked] = useState(false)
  const [latched, setLatched] = useState<string[]>([])
  const [keyNotice, setKeyNotice] = useState<KeyNotice>(null)
  const fullscreen = useFullscreen()

  // On a phone (a coarse pointer) the viewer is touch-first: the Keyboard
  // button raises the OS keyboard, typing through a hidden textarea
  // (SoftKeyboard), and the chrome is reached through the menu button rather
  // than woken by every touch. Decided once: it is a property of the device,
  // and flipping it mid-session would strand a focused textarea.
  const [touchUi] = useState(() => prefersSoftKeyboard())
  const softKeyboard = touchUi

  // Menu mode: both bars up and the stage paused, entered and left through
  // the menu button. On a phone it is the only way the bars come up. They
  // used to wake on every touch, and since they sit over the top and bottom
  // strips of the picture — the remote menu bar, Dock and taskbar — those
  // were then unreachable from a finger, which only ever hit our bar.
  const [menuOpen, setMenuOpen] = useState(false)
  const stageCovered = coversStage(overlay) || menuOpen
  const softKeyboardRef = useRef<SoftKeyboardHandle>(null)
  const composerOpen = softKeyboard && overlay === 'keyboard'

  // Sound is a preference, so it survives into the next session; whether the
  // browser is actually letting it play is this session's business. The
  // stage reports the latter, and the prompt it drives is the way to fix it.
  const stageRef = useRef<VideoStageHandle>(null)
  const [audioBlocked, setAudioBlocked] = useState(false)

  // The virtual cursor lives in PointerControl, not in React state: it is
  // updated on every pointer sample, and routing 120 Hz of that through a
  // re-render would make the gesture rules depend on render timing. `cursor`
  // here is only what the puck is drawn from.
  const controlRef = useRef<PointerControl | null>(null)
  if (controlRef.current === null) controlRef.current = new PointerControl()
  const control = controlRef.current
  const [cursor, setCursor] = useState<NormalisedPoint>(control.getCursor())

  // Chrome holds open while a panel is up — hiding it under an open sheet would
  // strand the user with no way back. A delay of 0 is the "never hide"
  // setting, which is the same thing as the auto-hide being disabled.
  // A mouse only: on a phone the bars are the menu's, down until it opens.
  const { visible, wake, hold } = useAutoHide(
    prefs.hideChromeAfterMs || 3000,
    !touchUi && !stageCovered && prefs.hideChromeAfterMs > 0,
  )
  const barsVisible = touchUi ? menuOpen : visible

  // Only while media is actually flowing: a lock held through a ten-second
  // handshake that then fails is a lock taken for nothing.
  useWakeLock(prefs.wakeLock && state.phase === 'streaming')

  // The device list says when each computer last worked. This is the only
  // place that knows the answer.
  useEffect(() => {
    if (state.phase === 'streaming' && deviceId) markConnected(deviceId, state.transport)
  }, [state.phase, state.transport, deviceId])

  useEffect(() => {
    if (deviceId) client.connect(deviceId)
    return () => client.end()
  }, [client, deviceId])

  useEffect(() => {
    if (stageCovered) hold()
  }, [stageCovered, hold])

  // A mouse brings the chrome back by resting on the top edge, not by moving:
  // see viewer/chromeReveal.ts for why hover must not wake it. Once it is
  // back it stays for as long as the mouse rests there — a bar that appears
  // under a still mouse and then times out from under it would have to be
  // summoned all over again — and the countdown starts when the mouse leaves.
  const revealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const revealedByEdge = useRef(false)
  useEffect(() => () => clearTimeout(revealTimer.current), [])

  const handleStageActivity = useCallback(
    (pointerType: string) => {
      if (!touchUi && pointerType !== 'mouse') wake()
    },
    [touchUi, wake],
  )

  const handlePointer = useCallback(
    (sample: StagePointerSample) => {
      // The stage holds focus on a touch (VideoStage `holdFocus`); this is
      // the belt to those braces, from inside the gesture, so an OS keyboard
      // that got dismissed anyway comes straight back.
      if (sample.kind === 'up') softKeyboardRef.current?.focus()
      if (atRevealEdge(sample)) {
        revealTimer.current ??= setTimeout(() => {
          revealTimer.current = undefined
          revealedByEdge.current = true
          hold()
        }, REVEAL_DWELL_MS)
      } else {
        if (revealTimer.current !== undefined) {
          clearTimeout(revealTimer.current)
          revealTimer.current = undefined
        }
        if (revealedByEdge.current) {
          revealedByEdge.current = false
          wake()
        }
      }

      for (const intent of control.handle(sample)) {
        // Only on press. A vibration per move would fire at the sample rate,
        // which is a phone buzzing continuously through a drag.
        if (intent.kind === 'down' && prefs.haptics) navigator.vibrate?.(8)
        client.sendPointer(intent)
      }
      setCursor(control.getCursor())
    },
    [client, control, hold, prefs.haptics, wake],
  )

  const handleWheel = useCallback(
    (sample: StageWheelSample) => {
      for (const intent of control.handleWheel(sample)) client.sendPointer(intent)
      setCursor(control.getCursor())
    },
    [client, control],
  )

  // Switching modes abandons whatever gesture is in flight, so a button held in
  // direct mode has to be released — the trackpad gesture that follows will
  // never send the `up` for it.
  useEffect(() => {
    for (const intent of control.setMode(pointerMode)) {
      client.sendPointer(intent)
    }
  }, [client, control, pointerMode])

  // Same hazard when a panel opens over the stage: the stage stops reporting
  // mid-drag, so the release that was coming never arrives. The host's deadman
  // would eventually let go, but a second of stuck mouse button is a second of
  // the desktop doing something nobody asked for.
  useEffect(() => {
    if (!stageCovered) return
    for (const intent of control.abandon()) {
      client.sendPointer(intent)
    }
  }, [client, control, stageCovered])

  // Same hazard at the end of the session: a finger still down when the stage
  // unmounts owes the desktop a release. The host's deadman covers the case
  // where this never arrives; this is the case where it can.
  useEffect(() => {
    return () => {
      for (const intent of control.abandon()) {
        client.sendPointer(intent)
      }
    }
  }, [client, control])

  const toggleMenu = useCallback(() => setMenuOpen((open) => !open), [])
  const closeMenu = useCallback(() => setMenuOpen(false), [])

  // Choosing anything closes the menu: what was chosen is now the thing being
  // used, and the stage comes back live underneath it.
  const handleAction = useCallback(
    (action: ViewerAction) => {
      setMenuOpen(false)
      wake()
      if (action === 'fullscreen') {
        void toggleFullscreen()
        return
      }
      if (action === 'sound') {
        setPref('sound', !prefs.sound)
        return
      }
      setOverlay((current) => (current === action ? null : action))
    },
    [prefs.sound, wake],
  )

  const toggleLatch = useCallback((code: string) => {
    setLatched((keys) => (keys.includes(code) ? keys.filter((k) => k !== code) : [...keys, code]))
  }, [])

  // The on-screen bar: a tap is a whole keystroke, with any latched modifiers
  // wrapped around it — pressed first, released last, like a hand would.
  const sendKey = useCallback(
    (code: string) => {
      const modifiers = latched.filter(isModifier)
      for (const modifier of modifiers) client.sendKey({ kind: 'down', code: modifier, repeat: false })
      client.sendKey({ kind: 'down', code, repeat: false })
      client.sendKey({ kind: 'up', code, repeat: false })
      for (const modifier of [...modifiers].reverse()) {
        client.sendKey({ kind: 'up', code: modifier, repeat: false })
      }
      setLatched([])
    },
    [client, latched],
  )

  // The soft keyboard's output: text as text, its edits as the key they are.
  // Latched modifiers are not applied to text (deferred, see the catalog):
  // the characters are already what the user meant.
  const handleComposerIntent = useCallback(
    (intent: ComposerIntent) => {
      if (intent.kind === 'text') {
        client.sendText(intent.text)
        return
      }
      client.sendKey({ kind: 'down', code: intent.code, repeat: false })
      client.sendKey({ kind: 'up', code: intent.code, repeat: false })
    },
    [client],
  )

  const handleComposerDismiss = useCallback(() => {
    setOverlay((current) => (current === 'keyboard' ? null : current))
  }, [])

  // The physical keyboard. Listened to on the window, not the stage: the
  // stage never takes focus, and keys should reach the desktop wherever the
  // mouse happens to be.
  const platformRef = useRef<ClientPlatform | null>(null)
  if (platformRef.current === null) platformRef.current = detectPlatform()
  const platform = platformRef.current
  const keyboardRef = useRef<KeyboardControl | null>(null)
  if (keyboardRef.current === null) keyboardRef.current = new KeyboardControl(platform)
  const keyboard = keyboardRef.current
  const streaming = state.phase === 'streaming'

  // Cmd ⇄ Ctrl. Read through a ref so a change does not re-run the listener
  // effect below (which would release every key as a side effect); instead,
  // the keys held under the old mapping are released under it first, or the
  // desktop would be left holding a Ctrl whose keyup arrives as a Cmd.
  const swap = shouldSwapModifiers(prefs.shortcutModifiers, platform, state.hostPlatform)
  const swapRef = useRef(swap)
  useEffect(() => {
    if (swapRef.current === swap) return
    for (const intent of keyboard.releaseAll()) {
      client.sendKey(translateIntent(intent, swapRef.current))
    }
    swapRef.current = swap
  }, [client, keyboard, swap])

  // A keyboard notice goes away on its own; the user can also dismiss it.
  useEffect(() => {
    if (keyNotice === null) return
    const timer = setTimeout(() => setKeyNotice(null), KEY_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [keyNotice])

  // Ctrl+W, Cmd+W and Cmd+Q cannot be cancelled by a page — but a page can
  // make the browser ask first. The prompt is the browser's own; its text is
  // not ours to write. This is the only "before" hook there is for a chord the
  // browser keeps, so it runs for the whole of a live session.
  useEffect(() => {
    if (!streaming) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      // Legacy engines want a string; modern ones ignore it. Both ways ask.
      event.returnValue = 'A remote session is live.'
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [streaming])

  useEffect(() => {
    if (!streaming) return
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    // The heads-up about browser-owned chords is shown once per session, the
    // first time the modifier they are built on goes down.
    let reservedShown = false
    const browserModifiers = browserShortcutModifiers(platform)

    const send = (intents: ReturnType<KeyboardControl['releaseAll']>) => {
      for (const intent of intents) client.sendKey(translateIntent(intent, swapRef.current))
    }

    const onKey = (event: KeyboardEvent) => {
      const composer = softKeyboardRef.current
      if (composer?.owns(event.target)) {
        // The soft keyboard's textarea. Its characters and edits stay with
        // it and arrive as a diff of its content; what it cannot type —
        // Tab, arrows, Escape, a chord from a hardware keyboard — goes on as
        // a physical key, and the typed context is stale once it has.
        if (composerKeepsKey(event)) return
        if (event.type === 'keydown' && !isModifier(event.code)) composer.reset()
      } else if (isEditable(event.target)) {
        // A field in one of our own panels keeps its keys.
        return
      }
      // In fullscreen, Esc is the browser's exit key and leaves fullscreen
      // whatever a page does — it would reach the desktop as a stray Escape
      // on the way out. The on-screen esc key still sends one on purpose.
      // (The keyup that follows is dropped by KeyboardControl: never pressed.)
      if (event.code === 'Escape' && isFullscreen()) return
      // Everything else is the desktop's: Tab must not move our focus, Space
      // must not scroll our page, Backspace must not navigate back. Keys the
      // browser or the OS reserve (Ctrl+W, Alt+Tab) never reach a page at
      // all — capturing those (Keyboard Lock) is the deferred shortcut work;
      // until then the user is told, before (here) and after (on blur).
      event.preventDefault()
      if (event.type === 'keydown' && !reservedShown && browserModifiers.includes(event.code)) {
        reservedShown = true
        setKeyNotice('reserved')
      }
      send(
        keyboard.handle({
          type: event.type === 'keydown' ? 'keydown' : 'keyup',
          code: event.code,
          repeat: event.repeat,
          at: event.timeStamp,
        }),
      )
      clearTimeout(flushTimer)
      if (keyboard.hasPending()) {
        flushTimer = setTimeout(() => send(keyboard.flushPending()), ALTGR_WINDOW_MS)
      }
    }

    const releaseAll = () => {
      clearTimeout(flushTimer)
      send(keyboard.releaseAll())
    }
    // Every way the keyups stop coming: the window loses focus (Alt+Tab,
    // clicking another app), the tab is hidden, the page is going away. A
    // modifier held at that moment means a chord the browser or OS took for
    // itself — Ctrl+T opened a tab, Alt+Tab switched apps — so say so when
    // the user gets back.
    const onFocusLost = () => {
      if (escapedToBrowser(keyboard.getHeld())) setKeyNotice('escaped')
      releaseAll()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onFocusLost()
    }

    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', onFocusLost)
    window.addEventListener('pagehide', onFocusLost)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', onFocusLost)
      window.removeEventListener('pagehide', onFocusLost)
      document.removeEventListener('visibilitychange', onVisibility)
      releaseAll()
    }
  }, [client, keyboard, platform, streaming])

  // ---- non-streaming phases render their own screen -----------------------

  if (state.phase === 'rejected' && state.rejectReason) {
    return (
      <ConnectRejected reason={state.rejectReason} deviceName={deviceName} />
    )
  }

  if (state.phase === 'ended') {
    return (
      <SessionEnded
        deviceName={deviceName}
        deviceId={state.device?.id ?? deviceId}
        durationSeconds={state.startedAt ? (Date.now() - state.startedAt) / 1000 : 0}
        averageFps={state.stats?.fps ?? null}
        relayed={state.transport === 'relayed'}
      />
    )
  }

  if (state.phase !== 'streaming' && state.phase !== 'reconnecting') {
    return (
      <Connecting
        deviceName={deviceName}
        steps={state.steps}
        onCancel={() => navigate('/')}
      />
    )
  }

  // ---- live ---------------------------------------------------------------

  const { status, label } = statusFor(state)
  const track = state.stats
    ? { width: state.stats.width, height: state.stats.height }
    : { width: 1920, height: 1080 }
  // The stage is dimmed whenever it is paused, so the pause can be seen.
  const dim = coversStage(overlay) ? 0.45 : menuOpen ? 0.3 : 0
  const reconnecting = state.phase === 'reconnecting'
  const activeDisplay = state.device?.displays.find((d) => d.id === state.activeDisplayId)

  return (
    <div className={styles.viewer}>
      <VideoStage
        ref={stageRef}
        trackSize={track}
        stream={state.stream}
        dim={reconnecting ? 0.66 : dim}
        onActivity={handleStageActivity}
        onPointer={stageCovered ? undefined : handlePointer}
        onWheel={stageCovered ? undefined : handleWheel}
        holdFocus={composerOpen}
        muted={!prefs.sound}
        onAudioBlocked={setAudioBlocked}
        pointerLock={pointerMode === 'game' && !stageCovered}
        onPointerLockChange={setMouseLocked}
      >
        {(box) =>
          pointerMode === 'trackpad' && !reconnecting ? (
            <CursorPuck point={cursor} box={box} />
          ) : null
        }
      </VideoStage>

      {/* Resting on the bars keeps them up, so a mouse reaching for a button
          is not raced by the auto-hide; the countdown starts on the way off.
          pointerover/out bubble (enter/leave do not), and the container is
          pointer-events: none, so only the bars and cards themselves count. */}
      <div className={styles.chrome} onPointerOver={hold} onPointerOut={wake}>
        {reconnecting ? (
          <ReconnectOverlay onEnd={() => client.end()} />
        ) : (
          <>
            {menuOpen ? <MenuScrim onClose={closeMenu} /> : null}

            <ViewerTopBar
              deviceName={deviceName}
              status={status}
              statusLabel={label}
              rttMs={state.stats?.rttMs ?? null}
              visible={barsVisible}
              onBack={() => client.end()}
            />

            <ViewerBottomBar
              active={overlay}
              fullscreen={fullscreen}
              sound={prefs.sound}
              visible={barsVisible}
              onAction={handleAction}
              onEnd={() => client.end()}
            />

            <MenuButton open={menuOpen} onToggle={toggleMenu} />

            {audioBlocked && prefs.sound && !stageCovered ? (
              <SoundPrompt onClick={() => void stageRef.current?.unmute()} />
            ) : null}

            {keyNotice === 'reserved' && overlay === null ? (
              <ViewerBanner>
                <Banner
                  tone="info"
                  icon="keyboard"
                  title="Some shortcuts stay with the browser"
                  action={{ label: 'Dismiss', onClick: () => setKeyNotice(null) }}
                >
                  {reservedShortcutLabels(platform).join(', ')} act on this browser, not on{' '}
                  {deviceName}. Use the on-screen modifier keys to send those.
                </Banner>
              </ViewerBanner>
            ) : keyNotice === 'escaped' && overlay === null ? (
              <ViewerBanner>
                <Banner
                  tone="warn"
                  icon="keyboard"
                  title="That shortcut went to the browser"
                  action={{ label: 'Dismiss', onClick: () => setKeyNotice(null) }}
                >
                  The window lost focus while a modifier was held, so the browser took the chord.
                  Every key was released on {deviceName}.
                </Banner>
              </ViewerBanner>
            ) : pointerMode === 'game' && !touchUi && !mouseLocked && overlay === null ? (
              <ViewerBanner>
                <Banner tone="info" icon="pointer" title="Click the screen to capture the mouse">
                  Game mode sends mouse movement as-is, the way a game reads it. Esc gives the
                  mouse back to the browser; click again to resume.
                </Banner>
              </ViewerBanner>
            ) : state.transport === 'relayed' && overlay === null && barsVisible ? (
              <ViewerBanner>
                <Banner tone="warn" title="Relayed connection">
                  No direct path to {deviceName}, so the stream is going through a relay. It stays
                  encrypted between your two devices, and may respond a little slower.
                </Banner>
              </ViewerBanner>
            ) : null}

            {overlay === 'stats' && state.stats ? <StatsOverlay stats={state.stats} /> : null}

            {overlay === 'pointer' ? (
              <FloatingControl>
                <SegmentedControl
                  label="Pointer mode"
                  floating
                  value={pointerMode}
                  onChange={(mode) => {
                    setPointerMode(mode)
                    setPref('pointerMode', mode)
                  }}
                  options={[
                    { value: 'trackpad', label: 'Trackpad' },
                    { value: 'direct', label: 'Direct' },
                    { value: 'game', label: 'Game' },
                  ]}
                />
              </FloatingControl>
            ) : null}

            {overlay === 'keyboard' && softKeyboard ? (
              // The phone: the OS keyboard and nothing of ours on top of it.
              // Its own hide key (iOS's tick, Android's back) puts it away,
              // through the textarea's blur. The modifier bar is deferred.
              <SoftKeyboard
                ref={softKeyboardRef}
                onIntent={handleComposerIntent}
                onDismiss={handleComposerDismiss}
              />
            ) : overlay === 'keyboard' ? (
              <ModifierBar latched={latched} onToggle={toggleLatch} onKey={sendKey} />
            ) : null}

            {overlay === 'quality' ? (
              <SidePanel
                title="Quality"
                onClose={() => setOverlay(null)}
                footer={<PanelFootNote label="Ceiling" value="1080p · 12 Mb/s" />}
              >
                <PanelSection label="PRIORITY">
                  <ListGroup>
                    {QUALITY_OPTIONS.map((option) => (
                      <ListRow
                        key={option.value}
                        label={option.label}
                        sub={option.sub}
                        selected={state.qualityPriority === option.value}
                        onClick={() => client.setQualityPriority(option.value)}
                      />
                    ))}
                  </ListGroup>
                </PanelSection>
              </SidePanel>
            ) : null}

            {overlay === 'monitor' ? (
              <SidePanel
                title="Display"
                onClose={() => setOverlay(null)}
                footer={
                  <PanelFootNote
                    label="Switching forces a keyframe"
                    value={activeDisplay ? formatResolution(activeDisplay.width, activeDisplay.height) : '—'}
                  />
                }
              >
                <PanelSection label="CAPTURED DISPLAY">
                  <ListGroup>
                    {(state.device?.displays ?? []).map((display) => (
                      <ListRow
                        key={display.id}
                        label={display.name}
                        value={formatResolution(display.width, display.height)}
                        selected={display.id === state.activeDisplayId}
                        onClick={() => client.setDisplay(display.id)}
                      />
                    ))}
                  </ListGroup>
                </PanelSection>
              </SidePanel>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
