import { useDesktop } from '../ui/useMediaQuery'

/** The blocks of a threshold workout: where each starts and ends on the page (percent), how tall it starts and ends, its zone. */
const blocks: readonly (readonly [from: number, to: number, start: number, end: number, zone: number])[] = [
  [0, 14.3, 40, 60, 2],
  [14.3, 18.6, 48, 48, 2],
  [18.6, 47.1, 78, 78, 4],
  [47.1, 54.3, 44, 44, 2],
  [54.3, 82.9, 78, 78, 4],
  [82.9, 90, 44, 44, 2],
  [90, 100, 40, 40, 1],
]

/**
 * A workout's profile along the foot of the account screens on a computer: a picture, nothing to read.
 * Drawn here from fixed figures, so the screens before sign-in don't load the catalog for it.
 */
export function AuthArt() {
  if (!useDesktop()) return null
  return (
    <div className="auth-art" aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        {blocks.map(([from, to, start, end, zone]) => (
          <path key={from} d={`M${from} 100 L${from} ${100 - start} L${to} ${100 - end} L${to} 100 Z`} fill={`var(--z${zone})`} />
        ))}
      </svg>
    </div>
  )
}
