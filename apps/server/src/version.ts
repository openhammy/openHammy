import pkg from '../package.json' with { type: 'json' }

/** The version of this build, from package.json. */
export const VERSION: string = pkg.version
