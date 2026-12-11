// Zwift Click, Play and Ride controllers as shifters: which of their buttons shift the virtual gear.
// Zwift publishes no specification. What is here follows the open reverse-engineered protocol the
// third-party controller apps use: a controller sends a message type byte (Click 0x37, Play 0x07,
// Ride 0x23) and a protocol buffer behind it, and a button that is down reads 0, not 1. The messages
// carry only varints and a few skipped fields, so a small reader does it without a dependency.

/** The services a controller offers: newer ones the 16-bit 0xFC82, older ones the vendor's own. */
export const zwiftServiceUuids = ['0000fc82-0000-1000-8000-00805f9b34fb', '00000001-19ca-4651-86e5-fa29dcdd09d1'] as const

/** The characteristics of either service: notifications, the handshake's write and its indications. */
export const zwiftCharacteristicUuids = {
  asynchronous: '00000002-19ca-4651-86e5-fa29dcdd09d1',
  handshakeWrite: '00000003-19ca-4651-86e5-fa29dcdd09d1',
  handshakeIndication: '00000004-19ca-4651-86e5-fa29dcdd09d1',
} as const

/** Device Information and its Firmware Revision String, which say whether the controller needs the Zwift app. */
export const deviceInformationService = 0x180a
export const firmwareRevisionCharacteristic = 0x2a26

/** "RideOn": written once to the handshake characteristic, which makes the controller send its buttons. */
export const rideOnBytes: readonly number[] = [0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e]

export type ControllerKind = 'click' | 'play' | 'ride'

const messageTypes: Readonly<Record<number, ControllerKind>> = { 0x37: 'click', 0x07: 'play', 0x23: 'ride' }

/** The two shift buttons as they are held down in one message. */
export interface ShiftButtons {
  /** The left hood, or the Click's minus. */
  readonly easier: boolean
  /** The right hood, or the Click's plus. */
  readonly harder: boolean
}

export interface ControllerFrame {
  readonly kind: ControllerKind
  readonly shift: ShiftButtons
}

/** The varint fields of a protocol buffer message, by field number. Other fields are skipped; undefined when it is malformed. */
function varintFields(bytes: readonly number[]): Map<number, bigint> | undefined {
  const fields = new Map<number, bigint>()
  let position = 0
  const varint = (): bigint | undefined => {
    let value = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = bytes[position]
      if (byte === undefined) return undefined
      position += 1
      value |= BigInt(byte & 0x7f) << shift
      if ((byte & 0x80) === 0) return value
    }
    return undefined
  }
  while (position < bytes.length) {
    const tag = varint()
    if (tag === undefined) return undefined
    const field = Number(tag >> 3n)
    switch (Number(tag & 7n)) {
      case 0: {
        const value = varint()
        if (value === undefined) return undefined
        fields.set(field, value)
        break
      }
      case 1:
        position += 8
        break
      case 2: {
        const length = varint()
        if (length === undefined) return undefined
        position += Number(length)
        break
      }
      case 5:
        position += 4
        break
      default:
        return undefined
    }
    if (position > bytes.length) return undefined
  }
  return fields
}

/** The bits of a Ride's button map that are the shift buttons on its left and right hood. */
const rideShiftLeft = 0x100
const rideShiftRight = 0x1000

/** A Play's analog paddle reads this when pulled all the way, either way. */
const fullPaddle = 100

/**
 * The shift buttons held down in one message from a controller, or undefined for a message that is
 * not a button state (battery, the handshake's answer, a malformed one). A field a message leaves out
 * has its protocol default, 0, which is "down" for a button: the controllers send idle buttons as 1.
 */
export function parseControllerFrame(bytes: readonly number[]): ControllerFrame | undefined {
  const type = bytes[0]
  const kind = type === undefined ? undefined : messageTypes[type]
  if (kind === undefined) return undefined
  const fields = varintFields(bytes.slice(1))
  if (fields === undefined || fields.size === 0) return undefined
  const down = (field: number): boolean => (fields.get(field) ?? 0n) === 0n
  switch (kind) {
    case 'click':
      return { kind, shift: { easier: down(2), harder: down(1) } }
    case 'play': {
      // A Play is one pod: field 1 says which hand it is (0 is the right). Its shift button or a full paddle pull shifts.
      const paddle = Math.abs(Number(BigInt.asIntN(32, fields.get(8) ?? 0n))) === fullPaddle
      const shifting = down(6) || paddle
      const right = down(1)
      return { kind, shift: { easier: shifting && !right, harder: shifting && right } }
    }
    case 'ride': {
      const map = fields.get(1)
      if (map === undefined) return undefined
      const buttons = Number(BigInt.asUintN(32, map))
      return { kind, shift: { easier: (buttons & rideShiftLeft) === 0, harder: (buttons & rideShiftRight) === 0 } }
    }
  }
}

/**
 * Turns held-down states into shifts: one per press, however many messages repeat the same state.
 * Each result is -1 (easier) or +1 (harder).
 */
export class ShiftEdges {
  private easier = false
  private harder = false

  update(shift: ShiftButtons): number[] {
    const shifts: number[] = []
    if (shift.easier && !this.easier) shifts.push(-1)
    if (shift.harder && !this.harder) shifts.push(1)
    this.easier = shift.easier
    this.harder = shift.harder
    return shifts
  }

  /** A new connection starts with every button up. */
  reset(): void {
    this.easier = false
    this.harder = false
  }
}

/** What the rider reads when the controller's firmware needs the Zwift app to unlock it. */
export const needsZwiftAppNote = 'Needs the Zwift app to connect it about once a day'

/** Whether a firmware revision (such as `1.3.1`) is 1.3 or newer, the ones that need the Zwift app; false when it cannot be read. */
export function firmwareNeedsZwiftApp(firmware: string | undefined): boolean {
  const match = firmware === undefined ? null : /^\s*(\d+)(?:\.(\d+))?/u.exec(firmware)
  if (match === null) return false
  const major = Number(match[1])
  const minor = Number(match[2] ?? 0)
  return major > 1 || (major === 1 && minor >= 3)
}

/** The firmware revision a Firmware Revision String characteristic holds. */
export function firmwareOfBytes(bytes: readonly number[]): string | undefined {
  const text = String.fromCharCode(...bytes.filter((byte) => byte !== 0)).trim()
  return text === '' ? undefined : text
}
