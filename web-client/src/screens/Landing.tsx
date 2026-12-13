import { useEffect, useId, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../components/Button'
import { Icon } from '../components/Icon'
import type { IconName } from '../components/Icon'
import { DesktopFrame } from '../mock/DesktopFrame'
import { cn } from '../lib/cn'
import styles from './Landing.module.css'

const STEPS = [
  [
    '1',
    'Install on the computer',
    'A normal app with a window and a menu-bar icon — not a hidden service. It runs while you want the computer reachable, and quits when you tell it to.',
  ],
  [
    '2',
    'Sign in once',
    'The app opens your browser to add the computer to your account. No password is kept on the computer, and there is no code to type.',
  ],
  [
    '3',
    'Open it from anywhere',
    'Sign in with the same account in a browser — on another computer, a tablet or a phone. Pick a computer that is awake and its screen is there.',
  ],
] as const

/* What travels during a session, and which way. `toYou` decides the direction
 * the dashes on the card move, which is the whole point of the card. */
const STREAMS = [
  {
    title: 'Picture',
    toYou: true,
    body: 'Captured on the GPU and encoded as H.264 by the hardware encoder. Frames never make a round trip through main memory.',
  },
  {
    title: 'Sound',
    toYou: true,
    body: "The computer's audio as its own Opus track, 48 kHz stereo, in step with the picture.",
  },
  {
    title: 'Pointer',
    toYou: false,
    body: 'Mouse, trackpad or touch, sent as fractions of the frame so it lands where you aimed at any resolution.',
  },
  {
    title: 'Keyboard',
    toYou: false,
    body: 'On its own ordered channel, so keystrokes never arrive out of order or get stuck behind pointer traffic.',
  },
] as const

const STATS = [
  ['1080p · 60', 'Picture target, frames per second', false],
  ['≤ 150 ms', 'Latency target', false],
  ['Peer-to-peer', 'Straight between your two devices', false],
  ['0 bytes', 'Of picture, sound or input through our servers', true],
] as const

/* Anything with a current browser. Listed twice in the markup so the strip
 * can loop without a seam; the second copy is hidden from assistive tech. */
const CONNECT_FROM = [
  'Mac',
  'Windows PC',
  'iPad',
  'iPhone',
  'Android phone',
  'Android tablet',
  'Chromebook',
  'Linux desktop',
]

const CHECKS = [
  'Only devices signed in to your account can reach your computers',
  'Each device holds its own credential, stored hashed on our side',
  'Remove a device and it is refused on its very next attempt',
]

/* The two ways in, named by which end the visitor is at: a device that wants
 * to reach a computer, or the computer itself. The first goes to sign-in,
 * which passes an already signed-in visitor straight on to their devices. */
const WAYS_IN = [
  {
    to: '/welcome',
    icon: 'monitor',
    title: 'Connect to a computer',
    body: 'From this device — another computer, a tablet or a phone.',
  },
  {
    to: '/install',
    icon: 'download',
    title: 'Set up this computer',
    body: 'Install the desktop app on the Mac or PC you want to reach.',
  },
] as const satisfies ReadonlyArray<{ to: string; icon: IconName; title: string; body: string }>

const delay = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` })

function GetStartedMenu() {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const menuId = useId()

  // Anywhere outside the menu, or Escape, closes it. Choosing an item is a
  // navigation, which unmounts the page and the menu with it.
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={wrap} className={styles.menuWrap}>
      <Button
        label="Get started"
        variant="secondary"
        icon={open ? 'chevron-up' : 'chevron-down'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
      />
      {open ? (
        <div id={menuId} role="menu" aria-label="Get started" className={styles.menu}>
          {WAYS_IN.map((way) => (
            <Link key={way.to} to={way.to} role="menuitem" className={styles.menuItem}>
              <span className={styles.menuIcon}>
                <Icon name={way.icon} size={20} />
              </span>
              <span className={styles.stack}>
                <span className={styles.menuTitle}>{way.title}</span>
                <span className={styles.menuBody}>{way.body}</span>
              </span>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/* One of the two screens in the hero. Both run the same pointer animation, so
 * the pointer moves in step on the device you hold and the computer you reach
 * — which is the product, in one picture. */
function Screen({ label, large = false }: { label: string; large?: boolean }) {
  return (
    <div className={cn(styles.bezel, large && styles.bezelLarge)}>
      <div className={styles.screen} role="img" aria-label={label}>
        <div className={styles.fill}>
          <DesktopFrame />
        </div>
        <svg className={styles.cursor} viewBox="0 0 12 18" aria-hidden="true">
          <path d="M1 1v14l3.6-3.4 2.3 5.2 2.2-1-2.3-5.1H11z" />
        </svg>
      </div>
    </div>
  )
}

export function Landing() {
  return (
    <div className={styles.page}>
      <nav className={cn(styles.inner, styles.nav)}>
        <span className={styles.brand}>
          <span className={styles.mark} aria-hidden="true" />
          RemoteHost
        </span>
        <span className={styles.navLinks}>
          {/* Real anchors, not styled spans: they have to work with a
            * middle-click, and the sections they point at carry the ids. */}
          <a className={styles.navLink} href="#how-it-works">
            How it works
          </a>
          <a className={styles.navLink} href="#architecture">
            Architecture
          </a>
          <a className={styles.navLink} href="#security">
            Security
          </a>
          <a className={styles.navLink} href="#requirements">
            Requirements
          </a>
        </span>
        <GetStartedMenu />
      </nav>

      <header className={cn(styles.inner, styles.hero)}>
        <span className={cn(styles.badge, 'rise')}>
          <span className={styles.badgeDot} />
          Pre-release · for macOS and Windows
        </span>
        <h1 className={cn(styles.h1, 'rise')} style={delay(80)}>
          Your computer, from <span className={styles.accent}>any screen.</span>
        </h1>
        <p className={cn(styles.lede, 'rise')} style={delay(160)}>
          Full control of your Mac or PC from any browser — on another computer, a tablet or a
          phone. Picture, sound and input travel straight between your two devices.
        </p>
        {/* There is no packaged build to download yet, so the first button
          * goes to the page that says so and gives the build steps, rather
          * than to a file that does not exist. */}
        <div className={cn(styles.ctaRow, 'rise')} style={delay(240)}>
          <Link to="/install">
            <Button label="Get the desktop app" icon="download" />
          </Link>
          <Link to="/welcome">
            <Button label="Connect to a computer" variant="secondary" />
          </Link>
        </div>
        <span className={cn(styles.fine, 'rise')} style={delay(300)}>
          Nothing to install on the device you connect from — it runs in the browser.
        </span>
      </header>

      <section className={cn(styles.inner, styles.stage, 'rise')} style={delay(360)} aria-label="A session, illustrated">
        <figure className={cn(styles.device, styles.deviceSmall)}>
          <Screen label="The same desktop, shown in a browser on the device you are using" />
          <figcaption className={styles.caption}>
            <strong>Where you are</strong>
            <span>Any browser</span>
          </figcaption>
        </figure>
        <div className={styles.lanes} aria-hidden="true">
          <span>picture · sound</span>
          <span className={cn('flow', styles.laneIn)} />
          <span className={cn('flow', styles.laneOut)} />
          <span className={styles.laneEnd}>pointer · keys</span>
        </div>
        <figure className={cn(styles.device, styles.deviceLarge)}>
          <Screen large label="Your computer's desktop, with the pointer moving as you move it" />
          <figcaption className={styles.caption}>
            <strong>Your computer</strong>
            <span>Illustration</span>
          </figcaption>
        </figure>
      </section>

      <div className={styles.ticker}>
        <div className={styles.tickerTrack}>
          {[false, true].map((copy) => (
            <div key={String(copy)} className={styles.tickerGroup} aria-hidden={copy || undefined}>
              <span className={styles.tickerLead}>Connect from</span>
              {CONNECT_FROM.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
          ))}
        </div>
      </div>

      <section className={cn(styles.inner, styles.stats)}>
        {STATS.map(([value, caption, accent]) => (
          <div key={caption} className={cn(styles.stat, styles.reveal)}>
            <span className={cn(styles.statValue, accent && styles.accent)}>{value}</span>
            <span className={styles.statCaption}>{caption}</span>
          </div>
        ))}
        <p className={styles.statsNote}>
          Design targets, not benchmarks — the first two are what the pipeline is built to hit, and
          the app shows you its own numbers live while a session runs. The last one is structural:
          there is no path through our servers for a frame to take.
        </p>
      </section>

      <section className={cn(styles.inner, styles.section)}>
        <h2 className={cn(styles.h2, styles.reveal)}>Four streams. Each one built for its job.</h2>
        <div className={styles.cards}>
          {STREAMS.map((stream) => (
            <article key={stream.title} className={cn(styles.card, styles.reveal)}>
              <span
                className={cn('flow', stream.toYou ? styles.laneIn : styles.laneOut)}
                aria-hidden="true"
              />
              <span className={styles.cardKicker}>{stream.toYou ? 'To you' : 'From you'}</span>
              <h3 className={styles.cardTitle}>{stream.title}</h3>
              <p className={styles.cardBody}>{stream.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={cn(styles.inner, styles.section)} id="how-it-works">
        <div className={cn(styles.heading, styles.reveal)}>
          <h2 className={styles.h2}>Set up once. Then just open it.</h2>
          <p className={styles.sub}>
            One account ties your devices together. Nothing to install on the device you connect
            from.
          </p>
        </div>
        <ol className={styles.cards}>
          {STEPS.map(([n, title, body]) => (
            <li key={n} className={cn(styles.card, styles.reveal)}>
              <span className={styles.stepNum}>{n}</span>
              <h3 className={styles.cardTitle}>{title}</h3>
              <p className={styles.cardBody}>{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className={cn(styles.inner, styles.section)} id="architecture">
        <h2 className={cn(styles.h2, styles.reveal)}>We introduce your devices. Then we step out.</h2>
        <div className={cn(styles.diagramScroll, styles.reveal)}>
          <div className={styles.diagram}>
            <span className={cn(styles.handshake, styles.handshakeLeft)} aria-hidden="true" />
            <div className={styles.server}>
              <span className={styles.cardKicker}>Our signalling server · handshake only</span>
              <span className={styles.nodeBody}>
                Sees who wants to talk to whom and passes the handshake. Never the screen, the
                sound or a keystroke.
              </span>
            </div>
            <span className={cn(styles.handshake, styles.handshakeRight)} aria-hidden="true" />

            <div className={styles.node}>
              <span className={styles.nodeTitle}>The device you use</span>
              <span className={styles.nodeBody}>Any current browser. Nothing to install.</span>
            </div>
            <div className={styles.link}>
              <span className={cn('flow', styles.laneIn, styles.laneThick)} aria-hidden="true" />
              <strong>Picture · sound · input</strong>
              <span className={styles.nodeBody}>Direct and encrypted by WebRTC.</span>
              <span className={cn('flow', styles.laneAccentOut, styles.laneThick)} aria-hidden="true" />
            </div>
            <div className={cn(styles.node, styles.nodeHost)}>
              <span className={styles.nodeTitle}>Your computer</span>
              <span className={styles.nodeBody}>Runs RemoteHost. Captures and encodes on the GPU.</span>
            </div>
          </div>
        </div>
        <p className={styles.statsNote}>
          One connection path, not two: the local route is picked whenever both devices are on the
          same network, with nothing for you to switch. On a network that allows no direct route at
          all, the same connection falls back to a relay, which only ever carries the encrypted
          stream and cannot read it.
        </p>
      </section>

      <section className={cn(styles.inner, styles.section, styles.split)} id="security">
        <div className={cn(styles.heading, styles.splitLead, styles.reveal)}>
          <h2 className={styles.h2}>Your screen never touches our servers.</h2>
          <p className={styles.sub}>
            Once your two devices have found each other, every frame and every input goes directly
            between them, encrypted end to end. There is no point in the middle where a recording
            could be made, because there is no point in the middle.
          </p>
        </div>
        <ul className={styles.checks}>
          {CHECKS.map((line) => (
            <li key={line} className={cn(styles.check, styles.reveal)}>
              <Icon name="check" size={20} strokeWidth={2.4} className={styles.checkIcon} />
              {line}
            </li>
          ))}
        </ul>
      </section>

      <section className={cn(styles.inner, styles.section)} id="requirements">
        <h2 className={cn(styles.h2, styles.reveal)}>Requirements</h2>
        <div className={cn(styles.reqGrid, styles.reveal)}>
          <div className={styles.reqCol}>
            <div className={styles.reqTitle}>On the computer you reach</div>
            <div className={styles.reqItem}>macOS 13 or later</div>
            <div className={styles.reqItem}>Windows 10 version 1903 or later</div>
            <div className={styles.reqItem}>A GPU from the last decade</div>
          </div>
          <div className={styles.reqCol}>
            <div className={styles.reqTitle}>On the device you connect from</div>
            <div className={styles.reqItem}>A current Chrome, Edge or Safari</div>
            <div className={styles.reqItem}>iOS 16 Safari or Android Chrome 110 or later</div>
            <div className={styles.reqItem}>No app store, no install</div>
          </div>
        </div>
      </section>

      <section className={cn(styles.inner, styles.closing)}>
        <h2 className={cn(styles.closingTitle, styles.reveal)}>
          Install it on the computer you want to reach.
        </h2>
        <Link to="/install" className={styles.reveal}>
          <Button label="Get the desktop app" icon="download" />
        </Link>
      </section>

      <footer className={styles.footer}>
        <div className={cn(styles.inner, styles.footerRow)}>
          <span className={styles.footerText}>RemoteHost</span>
          <Link className={styles.footerLink} to="/privacy">
            Privacy
          </Link>
          <Link className={styles.footerLink} to="/security">
            Security
          </Link>
          <Link className={styles.footerLink} to="/install">
            Install
          </Link>
          <span className={styles.footerEnd}>Pre-release</span>
        </div>
      </footer>
    </div>
  )
}
