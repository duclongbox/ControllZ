import type { ButtonHTMLAttributes } from 'react'
import { cn } from '../lib/cn'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import styles from './IconButton.module.css'

export type IconButtonStyle = 'ghost' | 'active' | 'filled' | 'danger'

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconName
  /** Required: the icon is decorative, so the button needs its own name. */
  label: string
  appearance?: IconButtonStyle
  size?: 'md' | 'lg'
  /** Also write the label beside the icon, where there is room for words. */
  showLabel?: boolean
}

export function IconButton({
  icon,
  label,
  appearance = 'ghost',
  size = 'lg',
  showLabel = false,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        styles.button,
        styles[appearance],
        size === 'md' && styles.sm,
        showLabel && styles.labelled,
        className,
      )}
      {...rest}
    >
      <Icon name={icon} size={size === 'md' ? 20 : 22} />
      {showLabel ? (
        <span className={styles.label} aria-hidden>
          {label}
        </span>
      ) : null}
    </button>
  )
}
