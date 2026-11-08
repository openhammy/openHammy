# packages/domain

The rules the client and, from Phase 1B, the server share: the workout model and its metrics, the
outline and editor, the Plan, collections, the details merge, validation and the words the screens
use. Nothing here touches the DOM, the network or storage, so it runs in plain Node tests.

`src/fixtures/` holds figures computed once by the original Swift implementation and frozen here
(`swiftParity.test.ts`, `planParity.test.ts` and the ride fixtures compare against them). Nothing
regenerates them any more: they are openHammy's own regression baseline.

Import from `@openhammy/domain`, or from a module path for the parts the index does not export
(`@openhammy/domain/rideRows`).
