import type { ReactNode } from 'react'
import { AppIcon } from './AppIcon'

/**
 * A full-screen message: starting up, loading riders, or an error with a way out. It carries the app
 * icon, and a quiet spinner while it only waits (a message with a way out has no spinner).
 */
export function Splash({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="splash" aria-live="polite">
      <AppIcon />
      <h1>{title}</h1>
      {children === undefined ? <span className="spinner" aria-hidden="true" /> : children}
    </main>
  )
}
