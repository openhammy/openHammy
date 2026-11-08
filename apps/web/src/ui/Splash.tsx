import type { ReactNode } from 'react'

/** A full-screen message: starting up, loading riders, or an error with a way out. */
export function Splash({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="splash" aria-live="polite">
      <h1 style={{ fontSize: 24 }}>{title}</h1>
      {children}
    </main>
  )
}
