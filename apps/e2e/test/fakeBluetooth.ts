import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type { FakeBluetooth } from '@openhammy/ride/fakeBluetooth'
import type { MemoryCapabilityStorage } from '@openhammy/ride/testing'
import type { WebBluetoothSensors, webBluetoothSupport } from '@openhammy/ride/webBluetooth'

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** What the init script leaves on the page's `globalThis`, for `page.evaluate` to use. */
export interface BluetoothBridge {
  readonly fake: FakeBluetooth
  readonly WebBluetoothSensors: typeof WebBluetoothSensors
  readonly MemoryCapabilityStorage: typeof MemoryCapabilityStorage
  readonly webBluetoothSupport: typeof webBluetoothSupport
}

/**
 * A script for `context.addInitScript` that puts the ride package's fake `navigator.bluetooth`
 * (packages/ride/src/fakeBluetooth.ts) on every page before the page's own scripts run, and leaves
 * the Web Bluetooth adapter beside it as `globalThis.openhammyBluetooth`. It is the package's
 * TypeScript bundled for the browser, so Chrome runs the same fake the Vitest tests use. The
 * trainer, strap and cadence sensor are added by the test, through `fake`.
 */
export async function fakeBluetoothInitScript(): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import { installFakeBluetooth } from '@openhammy/ride/fakeBluetooth'
        import { MemoryCapabilityStorage } from '@openhammy/ride/testing'
        import { WebBluetoothSensors, webBluetoothSupport } from '@openhammy/ride/webBluetooth'
        const fake = installFakeBluetooth(navigator)
        globalThis.openhammyBluetooth = { fake, WebBluetoothSensors, MemoryCapabilityStorage, webBluetoothSupport }
      `,
      resolveDir: root,
      loader: 'ts',
      sourcefile: 'fake-bluetooth-entry.ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  })
  const output = result.outputFiles[0]
  if (output === undefined) throw new Error('esbuild produced no output')
  return output.text
}
