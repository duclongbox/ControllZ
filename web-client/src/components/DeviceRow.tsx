import { cn } from '../lib/cn'
import { Button } from './Button'
import { Icon } from './Icon'
import styles from './DeviceRow.module.css'

/**
 * One computer in the list, as a card.
 *
 * The top of the card opens the computer's page; the footer repeats that as
 * "Details" and, when given `onStart`, offers the session directly. An offline
 * card still does both rather than being disabled — the next screen explains
 * why it cannot connect, which is more useful than a dead card.
 */
export function DeviceRow({
  name,
  meta,
  presence,
  onClick,
  onStart,
}: {
  name: string
  meta: string
  presence: 'online' | 'offline'
  onClick: () => void
  /** Go straight to the session. Without it the card only opens the detail. */
  onStart?: () => void
}) {
  const offline = presence === 'offline'
  return (
    <article className={cn(styles.card, offline && styles.offline)}>
      <button type="button" onClick={onClick} className={styles.main}>
        <span className={styles.top}>
          <span className={styles.avatar}>
            <Icon name="monitor" size={22} />
          </span>
          <span className={styles.badge}>
            <span className={styles.dot} />
            {offline ? 'Offline' : 'Online'}
          </span>
        </span>
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          <span className={styles.metaText}>{meta}</span>
        </span>
      </button>
      <div className={styles.footer}>
        {/* Hidden from assistive tech: the button above is the same action
         * and already carries the computer's name. */}
        <button type="button" className={styles.details} onClick={onClick} aria-hidden tabIndex={-1}>
          Details
        </button>
        {onStart ? <Button label="Start session" onClick={onStart} /> : null}
      </div>
    </article>
  )
}
