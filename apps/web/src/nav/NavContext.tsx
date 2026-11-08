import { type MouseEvent, type ReactNode, createContext, useContext, useEffect } from 'react'
import { goBack } from '../router'
import styles from './BackButton.module.css'

/** What the shell offers the screen it shows: where that screen's Back goes, for the top bar and the edge swipe. */
export interface Nav {
  setBack(target: string | null): void
}

export const NavContext = createContext<Nav | null>(null)

/**
 * The way back from a pushed screen (a workout, a collection, a ride) to the one under it. On a phone it
 * sits in the top bar: a round glass button with a chevron on iOS, Material's arrow on Android, the
 * screen's name read out but not shown. On a computer it is the link above the page, as before. Back is
 * the browser's own Back when the screen under it is the entry behind, so the system's gesture agrees.
 */
export function BackButton({ to, children }: { to: string; children: ReactNode }) {
  const nav = useContext(NavContext)
  useEffect(() => {
    nav?.setBack(to)
    return () => nav?.setBack(null)
  }, [nav, to])

  const onClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    goBack(to)
  }

  return (
    <a className={styles.back} href={to} onClick={onClick} data-nav-back="">
      <svg className={styles.chevron} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" />
      </svg>
      <svg className={styles.arrow} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 12H5M11 5l-7 7 7 7" />
      </svg>
      <span className={styles.label}>{children}</span>
    </a>
  )
}
