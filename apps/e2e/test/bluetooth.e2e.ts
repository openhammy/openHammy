import { type Browser, type BrowserContext, type Page, chromium } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BluetoothLike } from '@openhammy/ride/webBluetooth'
import { type BluetoothBridge, fakeBluetoothInitScript } from './fakeBluetooth'

// The ride package's Web Bluetooth adapter running in Chrome, over the same fake navigator.bluetooth
// its Vitest tests use (packages/ride/src/fakeBluetooth.ts), installed before the page starts. The
// page is blank: there is no ride screen yet. It is served from 127.0.0.1, which Chrome treats as a
// secure context, so the page sees the API a real HTTPS page would. These run on real timers, so the
// 3 s reconnect is a real 3 s.

const ADDRESS = 'http://127.0.0.1:41999'

let browser: Browser
let context: BrowserContext
let page: Page
const problems: string[] = []

beforeAll(async () => {
  const script = await fakeBluetoothInitScript()
  browser = await chromium.launch({ channel: process.env['E2E_BROWSER_CHANNEL'] ?? 'chrome' })
  context = await browser.newContext()
  await context.addInitScript({ content: script })
  await context.route(`${ADDRESS}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    return path === '/'
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Bluetooth</title><p>Blank page for the Bluetooth adapter.</p>' })
      : route.fulfill({ status: 204 })
  })
  page = await context.newPage()
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') problems.push(`console ${message.type()}: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`uncaught error: ${error.message}`))
  await page.goto(`${ADDRESS}/`)
})

afterAll(async () => {
  await browser?.close()
})

describe('the Web Bluetooth adapter in Chrome over the fake navigator.bluetooth', () => {
  it('sees Web Bluetooth, and getDevices for a silent reconnect', async () => {
    const support = await page.evaluate(() => {
      const bridge = (globalThis as unknown as { openhammyBluetooth: BluetoothBridge }).openhammyBluetooth
      const found = bridge.webBluetoothSupport()
      return { available: found.available, silent: found.available && found.canReconnectWithoutPicker }
    })
    expect(support).toStrictEqual({ available: true, silent: true })
  })

  it('pairs a trainer and a strap, engages ERG over the control point, and reconnects after a dropout with no chooser', async () => {
    const result = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { openhammyBluetooth: BluetoothBridge }).openhammyBluetooth
      const { fake } = bridge
      const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds))
      const until = async (condition: () => boolean, milliseconds = 8000): Promise<boolean> => {
        const deadline = Date.now() + milliseconds
        while (!condition()) {
          if (Date.now() > deadline) return false
          await sleep(25)
        }
        return true
      }
      const trainer = fake.addTrainer({ connectSeconds: 0.05 })
      const strap = fake.addHeartRateStrap()
      const sensors = new bridge.WebBluetoothSensors({ bluetooth: (navigator as unknown as { bluetooth: BluetoothLike }).bluetooth, storage: new bridge.MemoryCapabilityStorage() })

      const paired = [await sensors.pair('trainer'), await sensors.pair('heartRate')]
      const connected = await until(() => sensors.trainerConnected && sensors.isConnected('heartRate'))
      trainer.startStreaming(0.1)
      strap.startStreaming(0.5)
      const reading = await until(() => sensors.readings.power === 180 && sensors.readings.heartRate === 140)

      const acknowledged = await new Promise<boolean>((resolve) => sensors.setTarget(150, resolve))
      const granted = sensors.controlGranted
      const written = trainer.writes.map((bytes) => bytes.join(','))

      trainer.dropout()
      await until(() => !sensors.trainerConnected, 1000)
      const droppedState = sensors.stateOf('trainer')
      const droppedPower = sensors.readings.power
      const droppedAt = Date.now()
      const reconnected = await until(() => sensors.trainerConnected && sensors.readings.power === 180)
      const reconnectSeconds = (Date.now() - droppedAt) / 1000
      sensors.disconnectAll()
      return {
        paired: paired.map((outcome) => outcome.kind),
        connected,
        reading,
        acknowledged,
        granted,
        written,
        droppedState,
        droppedPower,
        reconnected,
        reconnectSeconds,
        pickerOpened: fake.requests.length,
        connects: trainer.connectAttempts,
      }
    })
    expect(result.paired).toStrictEqual(['paired', 'paired'])
    expect(result.connected).toBe(true)
    expect(result.reading).toBe(true)
    // Request Control, then the target, each acknowledged by the control point's indication.
    expect(result.written).toStrictEqual(['0', '5,150,0'])
    expect(result.acknowledged).toBe(true)
    expect(result.granted).toBe(true)
    expect(result.droppedState).toBe('Disconnected · Reconnecting')
    expect(result.droppedPower).toBeUndefined()
    expect(result.reconnected).toBe(true)
    // Searched for again after the 3 s of the reconnect policy, to the same device, not through the chooser.
    expect(result.reconnectSeconds).toBeGreaterThanOrEqual(2.9)
    expect(result.reconnectSeconds).toBeLessThan(6)
    expect(result.pickerOpened).toBe(2)
    expect(result.connects).toBe(2)
  })

  it('a refused control request leaves the trainer connected and measuring', async () => {
    const result = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { openhammyBluetooth: BluetoothBridge }).openhammyBluetooth
      const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds))
      const trainer = bridge.fake.addTrainer({ id: 'other-app-has-control', name: 'Busy trainer', script: { refusedControlRequests: Infinity } })
      const sensors = new bridge.WebBluetoothSensors({ bluetooth: (navigator as unknown as { bluetooth: BluetoothLike }).bluetooth, storage: new bridge.MemoryCapabilityStorage() })
      bridge.fake.chooseNext(trainer)
      await sensors.pair('trainer')
      await sleep(300)
      trainer.startStreaming(0.1)
      const answers: boolean[] = []
      sensors.setTarget(150, (success) => answers.push(success))
      await sleep(500)
      const outcome = {
        answers,
        failure: sensors.controlFailure,
        connected: sensors.trainerConnected,
        power: sensors.readings.power,
        granted: sensors.controlGranted,
      }
      sensors.disconnectAll()
      return outcome
    })
    expect(result.answers).toStrictEqual([false])
    expect(result.failure).toMatch(/Close other cycling apps/u)
    expect(result.connected).toBe(true)
    expect(result.power).toBe(180)
    expect(result.granted).toBe(false)
  })

  it('threw no error and logged no warning in the page', () => {
    expect(problems).toStrictEqual([])
  })
})
