import { type LibraryWorkout, type OutlineRow, clock, freeRowDetail, freeRowTitle, isFreeEffort, openEndedTitle, rowDepth, rowTitle, structureItems, targetLine, zoneName } from '@openhammy/domain'
import { zoneFill } from './ProfileChart'

/**
 * A workout's steps in order, each repeat followed by its own steps one level deeper: the zone's colour,
 * the step's name and target, and its length. With `head`, the columns are named above the list, as a
 * table's are (the desktop's Today).
 */
export function StructureList({ workout, rows, head = false }: { workout: LibraryWorkout; rows: readonly OutlineRow[]; head?: boolean }) {
  const items = structureItems(workout, rows)
  return (
    <>
      {head && (
        <div className="structure-head" aria-hidden="true">
          <span>Structure</span>
          <span>Target</span>
          <span>Time</span>
        </div>
      )}
      <ol className="inset-list structure-list">
        {items.map((item, index) => {
          if (item.kind === 'openEnded') {
            return (
              <li key={`open-${index}`} className="structure-row">
                <span className="bar" style={{ background: 'var(--label-3)' }} aria-hidden="true" />
                <span className="step-text">
                  <b>{openEndedTitle}</b>
                </span>
              </li>
            )
          }
          const row = item.row
          const free = isFreeEffort(workout, row)
          const detail = free ? freeRowDetail(row) : targetLine(row)
          const zone = row.target?.endZone ?? null
          return (
            <li key={row.path.join('.')} className="structure-row" style={{ '--depth': rowDepth(row) } as React.CSSProperties}>
              <span className="bar" style={{ background: row.target === null ? 'var(--label-3)' : zoneFill(zone) }} aria-hidden="true" />
              <span className="step-text">
                <b>{free ? freeRowTitle(row) : rowTitle(row)}</b>
                {detail !== null && <span>{detail}</span>}
                {zone !== null && !free && row.role.kind !== 'repeat' && <span className="sr-only">{zoneName(zone)}</span>}
              </span>
              <span className="step-time t">{clock(row.seconds)}</span>
            </li>
          )
        })}
      </ol>
    </>
  )
}
