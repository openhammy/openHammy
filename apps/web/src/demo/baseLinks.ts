// The app writes its links as paths from the root ("/plan"). A click is handled by the app's own router, which
// adds the demo's sub-path itself, but "open in a new tab" and "copy link" use the link's own address, which on a
// host with a sub-path would miss it. This puts the sub-path in front of every such link as it appears.
import { browserPath } from '../nav/base'

const needsBase = (href: string | null, base: string): href is string =>
  href !== null && href.startsWith('/') && !href.startsWith('//') && href !== base && !href.startsWith(`${base}/`) && !href.startsWith(`${base}?`)

function fix(anchor: HTMLAnchorElement, base: string): void {
  const href = anchor.getAttribute('href')
  if (needsBase(href, base)) anchor.setAttribute('href', browserPath(href, base))
}

/** Prefixes the links under `root` with `base` now and as the page changes; returns the function that stops it. A base of '' (the root of a host) does nothing. */
export function prefixAppLinks(root: HTMLElement, base: string): () => void {
  if (base === '') return () => undefined
  const all = (): void => root.querySelectorAll('a[href^="/"]').forEach((anchor) => fix(anchor as HTMLAnchorElement, base))
  all()
  const watcher = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target instanceof HTMLAnchorElement) fix(record.target, base)
      } else {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue
          if (node instanceof HTMLAnchorElement) fix(node, base)
          node.querySelectorAll('a[href^="/"]').forEach((anchor) => fix(anchor as HTMLAnchorElement, base))
        }
      }
    }
  })
  watcher.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] })
  return () => watcher.disconnect()
}
