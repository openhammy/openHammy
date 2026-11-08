import { type Catalog, parseCatalog } from '@openhammy/domain'

let loaded: Promise<Catalog> | null = null

/**
 * The curated Library and collections, from `catalog.json` in the `@openhammy/catalog` package, which
 * openHammy owns. It is bundled as a file of its own and fetched the first time the Library opens; a
 * failed fetch is tried again the next time.
 */
export function loadBundledCatalog(): Promise<Catalog> {
  loaded ??= import('@openhammy/catalog/catalog.json').then(
    (module) => parseCatalog(module.default as unknown),
    (error: unknown) => {
      loaded = null
      throw error
    },
  )
  return loaded
}
