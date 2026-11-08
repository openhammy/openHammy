import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { commitHaptic } from '../../platform'

/**
 * The app's buttons by what they do, drawn with the `.btn` classes in styles/app.css (iOS's filled,
 * tinted and plain buttons; Material 3's filled, tonal and text buttons on Android):
 *   filled       the one main action of a screen or sheet
 *   tinted       a secondary action
 *   plain        a quiet one, such as Cancel
 *   destructive  an action that deletes
 * A filled or destructive button taps the vibration motor on Android when it commits.
 */
export type ButtonVariant = 'filled' | 'tinted' | 'plain' | 'destructive'

const variants: Record<ButtonVariant, string> = {
  filled: 'btn-primary',
  tinted: 'btn-soft',
  plain: 'btn-ghost',
  destructive: 'btn-danger',
}

export function Button({
  variant = 'filled',
  size = 'regular',
  type = 'button',
  className,
  onClick,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  variant?: ButtonVariant
  size?: 'regular' | 'small'
  type?: 'button' | 'submit'
  children: ReactNode
}) {
  return (
    <button
      type={type}
      className={['btn', variants[variant], size === 'small' ? 'btn-small' : '', className ?? ''].filter((part) => part !== '').join(' ')}
      onClick={(event) => {
        if (variant === 'filled' || variant === 'destructive') commitHaptic()
        onClick?.(event)
      }}
      {...rest}
    >
      {children}
    </button>
  )
}
