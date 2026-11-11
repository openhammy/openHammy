// The addresses openHammy links to. Each place that links somewhere has its own constant, so a
// campaign link can be dropped in by changing one line here and nothing else.

/** The paid app's page on the App Store. */
export const HAMMY_APP_STORE_URL = 'https://apps.apple.com/app/id6820151693'

/** The paid-app line in the README. Put the campaign link (`…?pt=<provider>&ct=openhammy-readme`) here, and in README.md: a test keeps the two equal. */
export const HAMMY_LINK_README = HAMMY_APP_STORE_URL

/** The paid-app line in Settings. Put the campaign link (`…?pt=<provider>&ct=openhammy-settings`) here. */
export const HAMMY_LINK_SETTINGS = HAMMY_APP_STORE_URL

/** Where a release is announced, and the page that says how to update. */
export const RELEASES_URL = 'https://github.com/openhammy/openHammy/releases'
export const HOW_TO_UPDATE_URL = 'https://github.com/openhammy/openHammy/blob/main/docs/install.md#update'
/** The page that says how to put a backup back. */
export const HOW_TO_RESTORE_URL = 'https://github.com/openhammy/openHammy/blob/main/docs/backup-and-restore.md'
/** How to connect an AI app to this openHammy (the AI connection in Settings). */
export const HOW_TO_CONNECT_AI_URL = 'https://github.com/openhammy/openHammy/blob/main/docs/ai.md'
/** Release pages the update notice may link to; anything else GitHub sends back is not trusted as a link. */
export const RELEASES_URL_PREFIX = 'https://github.com/openhammy/openHammy/'
