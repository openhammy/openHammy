# packages/catalog

`catalog.json` is the curated workout library and its goal-based collections. openHammy owns this
file: edit it here. `packages/domain` parses it (`parseCatalog`) and the web client loads it as a
separate chunk the first time the Library opens.

The Swift-computed figures in `packages/domain/src/fixtures/swift` are checked against it by the
parity tests, so a change to a workout here may need its fixture updated by hand.
