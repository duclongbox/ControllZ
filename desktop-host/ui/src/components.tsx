import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

export function Button({
  label,
  onClick,
  variant = 'primary',
  disabled = false,
  full = false,
  icon,
}: {
  label: string
  onClick: () => void
  variant?: Variant
  disabled?: boolean
  full?: boolean
  icon?: IconName
}) {
  return (
    <button
      type="button"
      className={`button button-${variant}${full ? ' button-full' : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {label}
    </button>
  )
}

/** `sharing` is this computer's screen being watched: the one loud state. */
export type Tone = 'live' | 'sharing' | 'connecting' | 'offline' | 'error'

/** A status dot. `pulse` adds the outgoing ring that says "alive right now". */
export function StatusDot({ tone, pulse = false }: { tone: Tone; pulse?: boolean }) {
  return <span className={`dot dot-${tone}${pulse ? ' dot-pulse' : ''}`} aria-hidden="true" />
}

/** A small rounded status label: the window's one always-visible signal. */
export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`pill pill-${tone}`}>
      <StatusDot tone={tone} />
      {children}
    </span>
  )
}

export function Banner({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name="info" size={16} />
      <span>{children}</span>
    </div>
  )
}

/**
 * The statement at the top of a screen: an optional small label in the state's
 * colour, the title, then a line or two under it. `aside` sits to its right —
 * the one action that belongs to the whole screen.
 */
export function Hero({
  tone = 'connecting',
  kicker,
  title,
  aside,
  children,
}: {
  tone?: Tone
  kicker?: string
  title: ReactNode
  aside?: ReactNode
  children?: ReactNode
}) {
  return (
    <section className={`hero tone-${tone}`}>
      <div className="hero-text">
        {kicker ? <span className="kicker">{kicker}</span> : null}
        <h1>{title}</h1>
        {children}
      </div>
      {aside ? <div className="hero-aside">{aside}</div> : null}
    </section>
  )
}

/**
 * Two ends and the line between them: this computer on the left, whoever is
 * (or could be) on the other end on the right. Idle, the line is a still
 * dashed rule; in a session it becomes two lanes of moving dashes, one each
 * way — the same picture the browser client and the landing page draw.
 */
export function LinkPanel({
  left,
  right,
  flowing,
  caption,
}: {
  left: { icon: IconName; title: string; detail: string }
  right: { icon: IconName; title: string; detail: string }
  flowing: boolean
  caption?: string
}) {
  return (
    <div className={`link${flowing ? ' link-flowing' : ''}`}>
      <div className="link-end">
        <span className="link-icon link-icon-host">
          <Icon name={left.icon} size={26} />
        </span>
        <span className="link-text">
          <span className="link-title">{left.title}</span>
          <span className="link-detail">{left.detail}</span>
        </span>
      </div>
      {flowing ? (
        <div className="link-lanes" aria-hidden="true">
          <span className="lane-label">Picture and sound</span>
          <span className="flow flow-out" />
          <span className="flow flow-back" />
          <span className="lane-label lane-label-end">Pointer and keyboard</span>
        </div>
      ) : (
        <div className="link-lanes">
          <span className="lane-label lane-label-center">{caption}</span>
          <span className="link-idle" aria-hidden="true" />
        </div>
      )}
      <div className="link-end link-end-right">
        <span className="link-text">
          <span className="link-title">{right.title}</span>
          <span className="link-detail">{right.detail}</span>
        </span>
        <span className="link-icon">
          <Icon name={right.icon} size={26} />
        </span>
      </div>
    </div>
  )
}

/** A titled box of prose with one action at the bottom. */
export function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card">
      <h2 className="card-title">{title}</h2>
      {children}
      {action ? <div className="card-action">{action}</div> : null}
    </section>
  )
}

export function Tiles({ children }: { children: ReactNode }) {
  return <div className="tiles">{children}</div>
}

export function Tile({
  label,
  value,
  hint,
  wide = false,
}: {
  label: string
  value: ReactNode
  hint?: string
  wide?: boolean
}) {
  return (
    <div className={`tile${wide ? ' tile-wide' : ''}`}>
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      {hint ? <span className="tile-hint">{hint}</span> : null}
    </div>
  )
}

/** A titled group of rows, the unit the list screens are built from. */
export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="section">
      {title ? <h2 className="section-title">{title}</h2> : null}
      <div className="group">{children}</div>
    </section>
  )
}

export function Row({
  title,
  detail,
  icon,
  leading,
  trailing,
}: {
  title: string
  detail?: ReactNode
  icon?: IconName
  leading?: ReactNode
  trailing?: ReactNode
}) {
  return (
    <div className="row">
      {icon ? (
        <span className="chip">
          <Icon name={icon} size={16} />
        </span>
      ) : null}
      {leading}
      <div className="row-text">
        <span className="row-title">{title}</span>
        {detail ? <span className="row-detail">{detail}</span> : null}
      </div>
      {trailing ? <div className="row-trailing">{trailing}</div> : null}
    </div>
  )
}

export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="toggle"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  )
}
