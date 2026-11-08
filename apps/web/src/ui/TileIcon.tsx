import type { CSSProperties, ReactNode } from 'react'

// Settings-style icon tiles: a white glyph on a solid system colour, as the iPhone app draws its rows
// (RowIconTile). The glyphs are stroke drawings on a 24 px grid in the style of ui/Icon.

const glyphs = {
  bolt: <path d="M13 3L5 13.5h6L10 21l8-10.5h-6z" />,
  gauge: (
    <>
      <path d="M4.5 17a8.5 8.5 0 1 1 15 0" />
      <path d="M12 13l4-4" />
    </>
  ),
  mountain: <path d="M2.5 19.5l6-10 4 6 2.5-3.5 6.5 7.5z" />,
  flag: <path d="M5 21V4M5 4.5c4-2 6 2 10 0v9c-4 2-6-2-10 0" />,
  route: (
    <>
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="6" r="2" />
      <path d="M8 18h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6" />
    </>
  ),
  snowflake: <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" />,
  repeat: <path d="M4 11V9a3 3 0 0 1 3-3h12l-3-3M20 13v2a3 3 0 0 1-3 3H5l3 3" />,
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  heart: <path d="M3 12h4l2-5 4 10 2.5-5H21" />,
  weight: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="3.5" />
      <path d="M8 10.5a4 4 0 0 1 8 0M12 10.5l2-2" />
    </>
  ),
  ruler: (
    <>
      <path d="M3.5 16l12.5-12.5 4.5 4.5L8 20.5z" />
      <path d="M8 10.5l2.2 2.2M11 7.5l2.2 2.2M5.2 13.3l2.2 2.2" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M2.8 19c.6-3.3 3-5 6.2-5s5.6 1.7 6.2 5" />
      <path d="M16 5.6a3.2 3.2 0 0 1 0 5.8M18.5 14.6c1.6.7 2.4 2.1 2.7 4.4" />
    </>
  ),
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M16 7l3 3" />
    </>
  ),
  download: <path d="M12 3.5v12M7 10.5l5 5 5-5M4 20.5h16" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M3.5 7.5l8.5 6 8.5-6" />
    </>
  ),
  shield: <path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6zM8.5 12l2.5 2.5L15.5 10" />,
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
} satisfies Record<string, ReactNode>

export type TileGlyph = keyof typeof glyphs

export function TileIcon({ glyph, color, size = 32 }: { glyph: TileGlyph; color: string; size?: number }) {
  const style: CSSProperties = { background: color, width: size, height: size }
  return (
    <span className="tile-icon" style={style} aria-hidden="true">
      <svg
        width={Math.round(size * 0.62)}
        height={Math.round(size * 0.62)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {glyphs[glyph]}
      </svg>
    </span>
  )
}
