import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.e2e.ts'],
    // Starting Chrome and walking through the app takes seconds, not milliseconds.
    testTimeout: 120_000,
    hookTimeout: 60_000,
    // One server and one browser at a time keeps a failure easy to read.
    fileParallelism: false,
  },
})
