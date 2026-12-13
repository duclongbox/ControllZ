import { Fragment, useId, useRef } from 'react'
import { cn } from '../lib/cn'
import { normalisePairCode, PAIR_CODE_LENGTH as LENGTH } from '../lib/pairCode'
import styles from './CodeInput.module.css'

/**
 * Eight-character first-time pairing code entry (`pairCodeSubmit`), drawn as
 * two groups of four to match the desktop's `XXXX-XXXX`.
 *
 * A single real `<input>` sits invisibly over the cells so the keyboard, paste
 * and one-time-code autofill all behave; the cells are only a rendering of its
 * value. Lowercase is uppercased and the dash or anything outside the code
 * alphabet is dropped, so pasting `abcd-2345` just works. Submits
 * automatically on the eighth character — nobody should have to reach for a
 * Confirm button under a five-minute expiry.
 */
export function CodeInput({
  value,
  onChange,
  onComplete,
  invalid = false,
  disabled = false,
  autoFocus = false,
  label = 'Pairing code',
}: {
  value: string
  onChange: (next: string) => void
  onComplete?: (code: string) => void
  invalid?: boolean
  disabled?: boolean
  autoFocus?: boolean
  label?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const focusIndex = Math.min(value.length, LENGTH - 1)

  function handleChange(raw: string) {
    const code = normalisePairCode(raw)
    onChange(code)
    if (code.length === LENGTH) onComplete?.(code)
  }

  return (
    <div className={styles.field}>
      <div className={styles.wrap} aria-hidden="true">
        {Array.from({ length: LENGTH }, (_, i) => {
          const char = value[i]
          const focused = !disabled && !invalid && i === focusIndex && value.length < LENGTH
          return (
            <Fragment key={i}>
              {i === LENGTH / 2 ? <div className={styles.separator}>–</div> : null}
              <div
                className={cn(
                  styles.cell,
                  char && styles.filled,
                  focused && styles.focused,
                  invalid && styles.error,
                )}
              >
                {char ?? (focused ? <span className={styles.caret} /> : null)}
              </div>
            </Fragment>
          )
        })}
      </div>
      <input
        ref={inputRef}
        id={id}
        className={styles.input}
        type="text"
        inputMode="text"
        autoComplete="one-time-code"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        aria-label={label}
        aria-invalid={invalid}
        disabled={disabled}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => handleChange(e.target.value)}
      />
    </div>
  )
}
