import { profilePageFor, profilePath } from '../profile/routes'
import { type PageId, pageForPath, pages } from '../router'

// The navigation stack, as plain rules: how deep a path sits in its section, the screen one level up,
// which way a move goes (a push slides the new screen in from the side, a pop slides it back out), the
// stack each section keeps while another one is shown, and when a swipe from the left edge goes back.
// The addresses stay the ones router.ts has always used; the stack is worked out from them.

export type NavDirection = 'push' | 'pop' | 'none'

/** A path without its query string, hash and trailing slash. */
export function pathOnly(path: string): string {
  const bare = path.split(/[?#]/u)[0] ?? '/'
  return bare.length > 1 ? bare.replace(/\/+$/u, '') : bare === '' ? '/' : bare
}

function segments(path: string): string[] {
  return pathOnly(path)
    .split('/')
    .filter((part) => part !== '')
}

/**
 * How deep a path sits in its section: 0 for a section's own screens (the Plan, the Library's three
 * lists, History), 1 for a screen pushed on top of one (a workout, a collection, a ride), 2 for one
 * pushed on that (a collection's workout, About's Licences).
 */
export function depthOf(path: string): number {
  const parts = segments(path)
  const [section, kind] = parts
  if (section === undefined) return 0
  if (section === 'library') {
    if (kind === 'workout' || kind === 'collection') return Math.max(0, parts.length - 2)
    return 0
  }
  if (section === 'plan') return kind === 'workout' && parts.length > 2 ? 1 : 0
  // Profile's Settings tab on a computer, and the section of it a path names: Profile's own screen, not a pushed one.
  if (section === 'profile' && kind === 'settings') return 0
  // Licences is pushed on About.
  if (profilePageFor(pathOnly(path)) === 'licences') return 2
  return Math.max(0, parts.length - 1)
}

/** The section a path belongs to. */
export function tabOf(path: string): PageId {
  return pageForPath(pathOnly(path)).id
}

/** The root screen of a section: what tapping its tab twice comes back to. */
export function rootOf(tab: PageId): string {
  return pages.find((page) => page.id === tab)?.path ?? '/'
}

/**
 * The screen one level up when nothing better is known (the app was opened on a pushed screen): a
 * collection's workout goes back to the collection, a collection to Collections, Licences to About, every other pushed
 * screen to its section's root. Null on a section's own screens.
 */
export function parentOf(path: string): string | null {
  if (depthOf(path) === 0) return null
  const parts = segments(path)
  if (parts[0] === 'library' && parts[1] === 'collection') {
    return parts.length > 3 ? `/library/collection/${parts[2]!}` : '/library/collections'
  }
  if (profilePageFor(pathOnly(path)) === 'licences') return profilePath('about')
  return rootOf(tabOf(path))
}

/** Which way a move goes: deeper in the same section is a push, shallower a pop; a move to another section, or along the same level, is neither. */
export function directionBetween(from: string, to: string): NavDirection {
  if (pathOnly(from) === pathOnly(to) || tabOf(from) !== tabOf(to)) return 'none'
  const before = depthOf(from)
  const after = depthOf(to)
  if (after > before) return 'push'
  if (after < before) return 'pop'
  return 'none'
}

/**
 * The stack of screens each section holds. Showing a path records it in its section: a deeper path is
 * pushed, a path already in the stack pops back to it, and a path at the same level takes the top's
 * place. Another section's stack is left alone, so its tab brings back the screen it was on.
 */
export class TabStacks {
  private readonly stacks = new Map<PageId, string[]>()

  /** The section's stack, root first; a section never shown is just its root. */
  stack(tab: PageId): readonly string[] {
    return this.stacks.get(tab) ?? [rootOf(tab)]
  }

  /** The screen a section's tab opens: the one it was left on. */
  top(tab: PageId): string {
    const stack = this.stack(tab)
    return stack[stack.length - 1]!
  }

  /** Records that `path` (with its query) is showing. */
  show(path: string): void {
    const tab = tabOf(path)
    const depth = depthOf(path)
    const current = [...this.stack(tab)]
    const at = current.findIndex((entry) => pathOnly(entry) === pathOnly(path))
    let next: string[]
    if (at >= 0) {
      next = [...current.slice(0, at), path]
    } else {
      // Keep what sits under the new screen; fill the levels a link skipped with their parents.
      const below = current.filter((entry) => depthOf(entry) < depth)
      const last = below[below.length - 1]
      next = depth === 0 || (last !== undefined && depthOf(last) === depth - 1) ? [...below, path] : [...ancestors(path), path]
    }
    this.stacks.set(tab, next)
  }

  /** Back to a section's root: what tapping the tab of the section on screen does. */
  popToRoot(tab: PageId): string {
    const root = this.stack(tab)[0]!
    const path = depthOf(root) === 0 ? root : rootOf(tab)
    this.stacks.set(tab, [path])
    return path
  }
}

function ancestors(path: string): string[] {
  const chain: string[] = []
  for (let parent = parentOf(path); parent !== null; parent = parentOf(parent)) chain.unshift(parent)
  return chain
}

/** The left-edge band a swipe back starts in, in CSS pixels (UIKit's is about this wide). */
export const edgeWidth = 24

/**
 * Whether a swipe from the left edge, let go after moving `dx` pixels at `velocity` pixels per
 * millisecond (positive is rightwards), goes back. As in UIKit: past a third of the screen, or a
 * flick to the right.
 */
export function swipeGoesBack(dx: number, velocity: number, width: number): boolean {
  if (dx <= 0) return false
  if (velocity > 0.5 && dx > 30) return true
  if (velocity < -0.2) return false
  return dx > width / 3
}
