import type { ReactNode } from 'react'
import { type TileGlyph, TileIcon } from '../ui/TileIcon'
import type { MessageSource } from './profileStore'
import { useProfileState } from './profile-context'

/** A Settings-style row: a coloured tile, a title with an optional line under it, and what goes on the right. */
export function Row({
  glyph,
  color,
  title,
  detail,
  detailTestId,
  children,
}: {
  glyph: TileGlyph
  color: string
  title: string
  detail?: ReactNode
  detailTestId?: string
  children?: ReactNode
}) {
  return (
    <li className="row">
      <TileIcon glyph={glyph} color={color} />
      <div className="grow">
        <b>{title}</b>
        {detail !== undefined && detail !== null && <span data-testid={detailTestId}>{detail}</span>}
      </div>
      {children}
    </li>
  )
}

/** What the last change did or why it failed, under the control that made it. */
export function Status({ source }: { source: MessageSource }) {
  const { error, notice, source: from } = useProfileState()
  const mine = from === source
  return (
    <>
      <p className="form-error" role="alert" hidden={!mine || error === null}>
        {mine ? error : null}
      </p>
      {mine && notice !== null && (
        <p className="form-notice" role="status">
          {notice}
        </p>
      )}
    </>
  )
}

export function Footnote({ children }: { children: ReactNode }) {
  return <p className="footnote">{children}</p>
}
