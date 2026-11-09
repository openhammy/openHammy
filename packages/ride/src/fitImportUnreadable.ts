// Kept apart from fitImportPresentation so the web client can say this without loading the FIT reader.

import type { FitImportStage } from './fitImportPresentation'

/** The file couldn't be opened at all (moved, not downloaded yet, no permission). */
export const unreadableFitImport: Extract<FitImportStage, { kind: 'refused' }> = { kind: 'refused', message: "openHammy couldn't open this file. Try choosing it again." }
