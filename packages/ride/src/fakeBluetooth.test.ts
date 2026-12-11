// Not a Swift port: checks on the fake `navigator.bluetooth` itself, driven the way a page drives the
// real one, so the adapter's tests can trust it. It must answer as the browser does where the adapter
// depends on it, and as the scripted trainer of docs/erg-control.md does (coast 0 W, stall 30 W,
// pedal 180 W; control refused, refused three times, failed or late).
import { describe, expect, it } from 'vitest'
import { FakeBluetooth, installFakeBluetooth } from './fakeBluetooth'
import { bluetoothCharacteristics, bluetoothServices, sensorServices } from './sensors'
import { ScriptedTimers } from './testing'
import { type GattCharacteristic, type GattServer, type RequestDeviceOptions, bytesOfValue, fullUuid, shortUuid } from './webBluetooth'

const options = (service: number) => ({ filters: [{ services: [fullUuid(service)] }], optionalServices: sensorServices.map(fullUuid) })

async function characteristic(gatt: GattServer, service: number, uuid: number): Promise<GattCharacteristic> {
  const found = (await (await gatt.getPrimaryService(fullUuid(service))).getCharacteristics()).find((candidate) => shortUuid(candidate.uuid) === uuid)
  if (found === undefined) throw new Error(`no ${uuid.toString(16)}`)
  return found
}

async function nameOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
    return undefined
  } catch (error) {
    return (error as { name?: string }).name
  }
}

describe('the fake navigator.bluetooth as a browser', () => {
  it('lists only the devices the rider picked, and only where getDevices exists', async () => {
    const fake = new FakeBluetooth()
    fake.addTrainer()
    expect(await fake.getDevices?.()).toStrictEqual([])
    const device = await fake.requestDevice(options(bluetoothServices.fitnessMachine))
    expect(await fake.getDevices?.()).toStrictEqual([device])
    expect(new FakeBluetooth({ getDevices: false }).getDevices).toBeUndefined()
  })

  it('matches the chooser\'s filters against what a device advertises, and cancels when asked', async () => {
    const fake = new FakeBluetooth()
    fake.addTrainer()
    expect(await nameOf(fake.requestDevice(options(bluetoothServices.heartRate)))).toBe('NotFoundError')
    fake.addHeartRateStrap()
    expect((await fake.requestDevice(options(bluetoothServices.heartRate))).name).toBe('Scripted strap')
    fake.cancelChooser = true
    expect(await nameOf(fake.requestDevice(options(bluetoothServices.fitnessMachine)))).toBe('NotFoundError')
  })

  it('refuses a service the chooser did not allow, and a call on a link that is down', async () => {
    const fake = new FakeBluetooth()
    fake.addTrainer()
    const device = await fake.requestDevice({ filters: [{ services: [fullUuid(0x1826)] }], optionalServices: [] })
    const gatt = device.gatt as GattServer
    expect(await nameOf(gatt.getPrimaryService(fullUuid(0x1826)))).toBe('NetworkError')
    await gatt.connect()
    expect(gatt.connected).toBe(true)
    expect(await nameOf(gatt.getPrimaryService(fullUuid(0x1826)))).toBeUndefined()
    expect(await nameOf(gatt.getPrimaryService(fullUuid(0x180d)))).toBe('SecurityError')
    gatt.disconnect()
    expect(gatt.connected).toBe(false)
    expect(await nameOf(gatt.getPrimaryService(fullUuid(0x1826)))).toBe('NetworkError')
  })

  // The pairing failure in Bluefy on iPhone: the page showed "Pairing failed: 2" and Bluefy's log
  // said the request payload could not be parsed when services were sent as 16-bit numbers.
  it('answers as Chrome or as Bluefy to the forms a service can be named in', async () => {
    const asNumber = { filters: [{ services: [0x1826] }], optionalServices: [] } as unknown as RequestDeviceOptions
    const asUppercase = { filters: [{ services: ['00001826-0000-1000-8000-00805F9B34FB'] }], optionalServices: [] }
    const asString = { filters: [{ services: ['00001826-0000-1000-8000-00805f9b34fb'] }], optionalServices: [] }

    const chrome = new FakeBluetooth()
    chrome.addTrainer()
    expect((await chrome.requestDevice(asNumber)).name).toBe('Scripted trainer')
    expect(await nameOf(chrome.requestDevice(asUppercase))).toBe('TypeError')
    const viaChrome = await chrome.requestDevice(asString)
    await viaChrome.gatt?.connect()
    const chromeUuids = (await (await (viaChrome.gatt as GattServer).getPrimaryService('00001826-0000-1000-8000-00805f9b34fb')).getCharacteristics()).map((found) => found.uuid)
    expect(chromeUuids).toContain('00002ad2-0000-1000-8000-00805f9b34fb')

    const bluefy = new FakeBluetooth({ bluefy: true })
    bluefy.addTrainer()
    expect(await bluefy.requestDevice(asNumber).catch((refusal: unknown) => refusal)).toBe(2)
    const viaBluefy = await bluefy.requestDevice(asString)
    await viaBluefy.gatt?.connect()
    const gatt = viaBluefy.gatt as GattServer
    expect(await gatt.getPrimaryService(0x1826 as unknown as string).catch((refusal: unknown) => refusal)).toBe(2)
    const bluefyUuids = (await (await gatt.getPrimaryService('00001826-0000-1000-8000-00805f9b34fb')).getCharacteristics()).map((found) => found.uuid)
    expect(bluefyUuids).toContain('2AD2')
  })

  it('tells the page about a dropout once, after the call that caused it', async () => {
    const fake = new FakeBluetooth()
    const trainer = fake.addTrainer()
    const device = await fake.requestDevice(options(0x1826))
    let events = 0
    device.addEventListener('gattserverdisconnected', () => (events += 1))
    await device.gatt?.connect()
    trainer.dropout()
    expect(events).toBe(0)
    await Promise.resolve()
    expect(events).toBe(1)
    trainer.dropout()
    await Promise.resolve()
    expect(events).toBe(1)
  })

  it('a connect to a device that is out of range fails; one that hangs is aborted by disconnect()', async () => {
    const fake = new FakeBluetooth()
    const trainer = fake.addTrainer()
    const device = await fake.requestDevice(options(0x1826))
    trainer.connectBehavior = 'fails'
    expect(await nameOf(device.gatt?.connect() ?? Promise.resolve())).toBe('NetworkError')
    trainer.connectBehavior = 'hangs'
    const pending = nameOf(device.gatt?.connect() ?? Promise.resolve())
    device.gatt?.disconnect()
    expect(await pending).toBe('AbortError')
    trainer.connectBehavior = 'hangs'
    const waiting = device.gatt?.connect()
    trainer.bringIntoRange()
    await waiting
    expect(device.gatt?.connected).toBe(true)
  })

  it('takes a control point write only once its indications are on', async () => {
    const fake = new FakeBluetooth()
    fake.addTrainer()
    const device = await fake.requestDevice(options(0x1826))
    await device.gatt?.connect()
    const controlPoint = await characteristic(device.gatt as GattServer, 0x1826, bluetoothCharacteristics.controlPoint)
    expect(await nameOf(controlPoint.writeValueWithResponse?.(Uint8Array.of(0)) ?? Promise.resolve())).toBe('NetworkError')
    await controlPoint.startNotifications()
    expect(await nameOf(controlPoint.writeValueWithResponse?.(Uint8Array.of(0)) ?? Promise.resolve())).toBeUndefined()
    // Reading is for read characteristics only.
    expect(await nameOf(controlPoint.readValue())).toBe('NotSupportedError')
  })

  it('goes off and on: every link drops, the chooser finds nothing, and the page is told', async () => {
    const fake = new FakeBluetooth()
    const trainer = fake.addTrainer()
    const device = await fake.requestDevice(options(0x1826))
    await device.gatt?.connect()
    const values: (boolean | undefined)[] = []
    fake.addEventListener('availabilitychanged', (event) => values.push(event.value))
    fake.setAvailable(false)
    expect(trainer.linkUp).toBe(false)
    expect(await fake.getAvailability()).toBe(false)
    expect(await nameOf(fake.requestDevice(options(0x1826)))).toBe('NotFoundError')
    fake.setAvailable(true)
    expect(values).toStrictEqual([false, true])
  })

  it('installs itself as navigator.bluetooth', () => {
    const page = {}
    const fake = installFakeBluetooth(page)
    expect((page as { bluetooth?: unknown }).bluetooth).toBe(fake)
  })
})

describe('the scripted trainer behind it', () => {
  async function connected(script: Parameters<FakeBluetooth['addTrainer']>[0] = {}) {
    const timers = new ScriptedTimers()
    const fake = new FakeBluetooth({ schedule: timers.schedule })
    const trainer = fake.addTrainer(script)
    const device = await fake.requestDevice(options(0x1826))
    await device.gatt?.connect()
    const gatt = device.gatt as GattServer
    const controlPoint = await characteristic(gatt, 0x1826, bluetoothCharacteristics.controlPoint)
    const responses: number[][] = []
    controlPoint.addEventListener('characteristicvaluechanged', (event) => responses.push(bytesOfValue(event.target?.value) ?? []))
    await controlPoint.startNotifications()
    const write = (bytes: number[]) => controlPoint.writeValueWithResponse?.(Uint8Array.from(bytes))
    return { timers, fake, trainer, gatt, controlPoint, responses, write }
  }

  it('answers each command with 0x80, the opcode and the result, 40 ms later', async () => {
    const rig = await connected()
    await rig.write([0x00])
    expect(rig.responses).toStrictEqual([])
    rig.timers.advance(0.04)
    expect(rig.responses).toStrictEqual([[0x80, 0x00, 0x01]])
    await rig.write([0x05, 150, 0])
    rig.timers.advance(0.04)
    expect(rig.responses.at(-1)).toStrictEqual([0x80, 0x05, 0x01])
    expect(rig.trainer.targetWrites).toStrictEqual([150])
  })

  it('refuses the first three control requests and then grants; fails targets; refuses releases; answers late', async () => {
    const thrice = await connected({ script: { refusedControlRequests: 3 } })
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await thrice.write([0x00])
      thrice.timers.advance(0.04)
    }
    expect(thrice.responses.map((response) => response[2])).toStrictEqual([5, 5, 5, 1])

    const failing = await connected({ script: { failTargetPower: true, refuseRelease: true } })
    await failing.write([0x05, 100, 0])
    failing.timers.advance(0.04)
    await failing.write([0x11, 0, 0, 0, 0, 40, 51])
    failing.timers.advance(0.04)
    await failing.write([0x04, 0])
    failing.timers.advance(0.04)
    expect(failing.responses).toStrictEqual([[0x80, 0x05, 4], [0x80, 0x11, 5], [0x80, 0x04, 5]])

    const late = await connected({ script: { delayed: true } })
    await late.write([0x00])
    late.timers.advance(1.4)
    expect(late.responses).toStrictEqual([])
    late.timers.advance(0.2)
    expect(late.responses).toStrictEqual([[0x80, 0x00, 0x01]])
  })

  it('never delivers a response on a link that has since dropped', async () => {
    const rig = await connected()
    await rig.write([0x00])
    rig.trainer.dropout()
    rig.timers.advance(0.1)
    expect(rig.responses).toStrictEqual([])
  })

  it('reports coast as 0 W, stall as 30 W and pedal as 180 W in Indoor Bike Data', async () => {
    const rig = await connected()
    const bike = await characteristic(rig.gatt, 0x1826, bluetoothCharacteristics.indoorBikeData)
    const packets: number[][] = []
    bike.addEventListener('characteristicvaluechanged', (event) => packets.push(bytesOfValue(event.target?.value) ?? []))
    await bike.startNotifications()
    for (const mode of ['coast', 'stall', 'pedal'] as const) {
      rig.trainer.mode = mode
      rig.trainer.emitMeasurement()
    }
    expect(packets).toStrictEqual([[0x41, 0, 0, 0], [0x41, 0, 30, 0], [0x41, 0, 180, 0]])
  })

  it('streams on the schedule while subscribed and stops when told', async () => {
    const rig = await connected()
    const bike = await characteristic(rig.gatt, 0x1826, bluetoothCharacteristics.indoorBikeData)
    let count = 0
    bike.addEventListener('characteristicvaluechanged', () => (count += 1))
    rig.trainer.startStreaming(0.5)
    rig.timers.advance(2)
    expect(count).toBe(0)
    await bike.startNotifications()
    rig.timers.advance(2)
    expect(count).toBe(4)
    rig.trainer.stopStreaming()
    rig.timers.advance(2)
    expect(count).toBe(4)
  })

  it('reads the feature, power range and resistance range of a D100-like trainer', async () => {
    const rig = await connected()
    const read = async (uuid: number): Promise<number[]> => bytesOfValue(await (await characteristic(rig.gatt, 0x1826, uuid)).readValue()) ?? []
    expect(await read(bluetoothCharacteristics.fitnessMachineFeature)).toStrictEqual([0x87, 0x44, 0, 0, 0x0c, 0x20, 0, 0])
    expect(await read(bluetoothCharacteristics.supportedPowerRange)).toStrictEqual([30, 0, 88, 2, 1, 0])
    expect(await read(bluetoothCharacteristics.supportedResistanceLevelRange)).toStrictEqual([0, 0, 0xe8, 3, 10, 0])
  })
})
