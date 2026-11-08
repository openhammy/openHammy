// The Library's addresses. The Library page owns every path under /library:
//   /library                           Curated
//   /library/collections               Collections
//   /library/mine                      My workouts
//   /library/workout/<id>              a workout (curated or the rider's own)
//   /library/collection/<id>           a collection
//   /library/collection/<id>/<workout> one of a collection's workouts

export type LibraryTab = 'curated' | 'collections' | 'mine'

export type LibraryRoute =
  | { readonly kind: 'list'; readonly tab: LibraryTab }
  | { readonly kind: 'workout'; readonly id: string }
  | { readonly kind: 'collection'; readonly id: string }
  | { readonly kind: 'collectionWorkout'; readonly collectionId: string; readonly workoutId: string }

const decode = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export function parseLibraryPath(pathname: string): LibraryRoute {
  const parts = pathname.split('/').filter((part) => part !== '').map(decode)
  if (parts[0] !== 'library') return { kind: 'list', tab: 'curated' }
  const [, section, first, second] = parts
  switch (section) {
    case 'collections':
      return { kind: 'list', tab: 'collections' }
    case 'mine':
      return { kind: 'list', tab: 'mine' }
    case 'workout':
      return first === undefined ? { kind: 'list', tab: 'curated' } : { kind: 'workout', id: first }
    case 'collection':
      if (first === undefined) return { kind: 'list', tab: 'collections' }
      return second === undefined ? { kind: 'collection', id: first } : { kind: 'collectionWorkout', collectionId: first, workoutId: second }
    default:
      return { kind: 'list', tab: 'curated' }
  }
}

export function libraryPath(route: LibraryRoute): string {
  const encode = encodeURIComponent
  switch (route.kind) {
    case 'list':
      return route.tab === 'curated' ? '/library' : `/library/${route.tab}`
    case 'workout':
      return `/library/workout/${encode(route.id)}`
    case 'collection':
      return `/library/collection/${encode(route.id)}`
    case 'collectionWorkout':
      return `/library/collection/${encode(route.collectionId)}/${encode(route.workoutId)}`
  }
}
