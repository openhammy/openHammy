import type { ReactNode } from 'react'

/**
 * A wide screen's column and pane side by side (the Plan's, History's), as Hammy's iPad and Mac have them: the column is the list, the pane
 * is what is chosen in it. Each scrolls on its own under the page's edge (styles/split.css); on a phone and in portrait there is no pane
 * and the screens keep their single column.
 */
export function SplitView({
  label,
  paneLabel,
  column,
  pane,
  mode,
}: {
  /** The column's name for a screen reader: "Plan", "History". */
  label: string
  paneLabel: string
  column: ReactNode
  pane: ReactNode
  /** What the pane is showing, for the styles ('month' shows a calendar, not a page). */
  mode?: string
}) {
  return (
    <div className="split" data-mode={mode}>
      <section className="split-column" aria-label={label}>
        {column}
      </section>
      <section className="split-pane" aria-label={paneLabel}>
        {pane}
      </section>
    </div>
  )
}
