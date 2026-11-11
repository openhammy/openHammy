import { Component, type ErrorInfo, type ReactNode, Suspense } from 'react'

interface State {
  readonly failed: boolean
}

/** What shows when a screen's code could not be fetched (a connection lost before it was fetched ahead). Reloading asks again. */
class Boundary extends Component<{ children: ReactNode; overlay: boolean }, State> {
  override state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // The message below is all there is to say; nothing is reported anywhere.
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" style={this.props.overlay ? overlayStyle : inlineStyle}>
        <p className="muted">This screen could not be loaded. Check the connection and try again.</p>
        <button type="button" className="btn btn-primary btn-small" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    )
  }
}

const inlineStyle = { padding: '32px 16px', display: 'grid', gap: 12, justifyItems: 'start' } as const
// Over the whole viewport, above the app and the ride's own screens (z-index 80), so a ride screen that fails is not drawn below the fold.
const overlayStyle = { ...inlineStyle, position: 'fixed', inset: 0, zIndex: 90, alignContent: 'center', background: 'var(--group)', color: 'var(--label)' } as const

/**
 * Holds a screen that may still be arriving: nothing is drawn while it does, and a failure to fetch it shows a message with a Reload button.
 * `overlay` draws that message over the whole viewport, for screens that are themselves drawn above the app (the ride's).
 */
export function ScreenBoundary({ children, overlay = false }: { children: ReactNode; overlay?: boolean }) {
  return (
    <Boundary overlay={overlay}>
      <Suspense fallback={null}>{children}</Suspense>
    </Boundary>
  )
}
