import type { ReactNode } from 'react'

// A few stroke glyphs in the shell's drawing style (24 px grid, 1.9 stroke, round caps) that only History uses.
const paths = {
  chevron: <path d="M9.5 5.5l6.5 6.5-6.5 6.5" />,
  back: <path d="M14.5 5.5L8 12l6.5 6.5" />,
  complete: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.3l2.7 2.7L16 9.6" />
    </>
  ),
  stopped: (
    <>
      <circle cx="12" cy="12" r="9" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
    </>
  ),
  recovered: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 11.5h5a2.5 2.5 0 0 1 0 5H11M8.5 11.5l2.5-2.5M8.5 11.5l2.5 2.5" />
    </>
  ),
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" />,
} satisfies Record<string, ReactNode>

export type GlyphName = keyof typeof paths

export function Glyph({ name, size = 20 }: { name: GlyphName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}
