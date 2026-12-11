// Intent: a Zwift Click, Play or Ride shifts the virtual gear, once per press (the approved plan's piece 3).
//
// No capture of a Click, Play or Ride has been published as bytes except one Click V2 message, which
// is the Ride-format frame below. The other frames are encoded by hand from the published protocol
// definition (field numbers, and 0 meaning a button is down). Pressing each controller and comparing
// is the captain's step after merge.
import { describe, expect, it } from 'vitest'
import {
  ShiftEdges,
  firmwareNeedsZwiftApp,
  firmwareOfBytes,
  needsZwiftAppNote,
  parseControllerFrame,
  rideOnBytes,
} from './zwiftController'

const easier = { easier: true, harder: false }
const harder = { easier: false, harder: true }
const none = { easier: false, harder: false }

describe('Zwift Click', () => {
  it('reads minus as easier and plus as harder', () => {
    expect(parseControllerFrame([0x37, 0x08, 0x01, 0x10, 0x00])).toEqual({ kind: 'click', shift: easier })
    expect(parseControllerFrame([0x37, 0x08, 0x00, 0x10, 0x01])).toEqual({ kind: 'click', shift: harder })
  })

  it('reads both buttons up as no shift', () => {
    expect(parseControllerFrame([0x37, 0x08, 0x01, 0x10, 0x01])).toEqual({ kind: 'click', shift: none })
  })
})

describe('Zwift Play', () => {
  // Fields 1 (right pad), 2 to 5 (the face buttons), 6 (shift) and 7 (on) are 1 when up.
  const idleRight = [0x07, 0x08, 0x00, 0x10, 0x01, 0x18, 0x01, 0x20, 0x01, 0x28, 0x01, 0x30, 0x01, 0x38, 0x01]
  const idleLeft = [0x07, 0x08, 0x01, 0x10, 0x01, 0x18, 0x01, 0x20, 0x01, 0x28, 0x01, 0x30, 0x01, 0x38, 0x01]

  it('shifts harder from the right pod and easier from the left pod', () => {
    expect(parseControllerFrame([0x07, 0x08, 0x00, 0x10, 0x01, 0x18, 0x01, 0x20, 0x01, 0x28, 0x01, 0x30, 0x00, 0x38, 0x01])).toEqual({ kind: 'play', shift: harder })
    expect(parseControllerFrame([0x07, 0x08, 0x01, 0x10, 0x01, 0x18, 0x01, 0x20, 0x01, 0x28, 0x01, 0x30, 0x00, 0x38, 0x01])).toEqual({ kind: 'play', shift: easier })
  })

  it('shifts on a paddle pulled all the way, in either direction', () => {
    expect(parseControllerFrame([...idleLeft, 0x40, 0x64])?.shift).toEqual(easier)
    // -100 as a 10-byte varint, as a protocol buffer writes a negative int32.
    expect(parseControllerFrame([...idleRight, 0x40, 0x9c, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01])?.shift).toEqual(harder)
  })

  it('does not shift on a half-pulled paddle or another button', () => {
    expect(parseControllerFrame([...idleRight, 0x40, 0x32])?.shift).toEqual(none)
    expect(parseControllerFrame([0x07, 0x08, 0x00, 0x10, 0x00, 0x18, 0x01, 0x20, 0x01, 0x28, 0x01, 0x30, 0x01, 0x38, 0x01])?.shift).toEqual(none)
  })
})

describe('Zwift Ride', () => {
  it('reads the left hood as easier and the right hood as harder', () => {
    expect(parseControllerFrame([0x23, 0x08, 0xff, 0xfd, 0xff, 0xff, 0x0f])).toEqual({ kind: 'ride', shift: easier })
    expect(parseControllerFrame([0x23, 0x08, 0xff, 0xdf, 0xff, 0xff, 0x0f])).toEqual({ kind: 'ride', shift: harder })
  })

  it('reads every button up as no shift', () => {
    expect(parseControllerFrame([0x23, 0x08, 0xff, 0xff, 0xff, 0xff, 0x0f])?.shift).toEqual(none)
  })

  it('does not shift on the frame a Click V2 sent for another button', () => {
    expect(parseControllerFrame([0x23, 0x08, 0xff, 0xff, 0xfe, 0xff, 0x0f])?.shift).toEqual(none)
  })

  it('skips the analog paddles that follow the button map', () => {
    const withPaddle = [0x23, 0x08, 0xff, 0xdf, 0xff, 0xff, 0x0f, 0x1a, 0x04, 0x08, 0x01, 0x10, 0x64]
    expect(parseControllerFrame(withPaddle)?.shift).toEqual(harder)
  })
})

describe('other messages', () => {
  it('ignores the handshake answer, battery messages and empty or broken ones', () => {
    expect(parseControllerFrame([0x52, 0x69, 0x64, 0x65, 0x4f, 0x6e, 0x01, 0x03])).toBeUndefined()
    expect(parseControllerFrame([0x19, 0x08, 0x01])).toBeUndefined()
    expect(parseControllerFrame([])).toBeUndefined()
    expect(parseControllerFrame([0x37])).toBeUndefined()
    expect(parseControllerFrame([0x37, 0x08])).toBeUndefined()
    expect(parseControllerFrame([0x23, 0x1a, 0x09, 0x01])).toBeUndefined()
  })

  it('writes RideOn for the handshake', () => {
    expect(String.fromCharCode(...rideOnBytes)).toBe('RideOn')
  })
})

describe('one press shifts once', () => {
  it('turns a press repeated in many messages into one shift per button', () => {
    const edges = new ShiftEdges()
    expect(edges.update(none)).toEqual([])
    expect(edges.update(harder)).toEqual([1])
    expect(edges.update(harder)).toEqual([])
    expect(edges.update(harder)).toEqual([])
    expect(edges.update(none)).toEqual([])
    expect(edges.update(harder)).toEqual([1])
    expect(edges.update(easier)).toEqual([-1])
  })

  it('shifts both ways when both buttons go down at once', () => {
    const edges = new ShiftEdges()
    expect(edges.update({ easier: true, harder: true })).toEqual([-1, 1])
  })

  it('counts a button already down on a new connection as a new press', () => {
    const edges = new ShiftEdges()
    edges.update(harder)
    edges.reset()
    expect(edges.update(harder)).toEqual([1])
  })
})

describe('firmware', () => {
  it('needs the Zwift app from 1.3', () => {
    expect(firmwareNeedsZwiftApp('1.2.0')).toBe(false)
    expect(firmwareNeedsZwiftApp('1.2.0.24')).toBe(false)
    expect(firmwareNeedsZwiftApp('1.3.0')).toBe(true)
    expect(firmwareNeedsZwiftApp('1.3')).toBe(true)
    expect(firmwareNeedsZwiftApp('2.0.1')).toBe(true)
    expect(firmwareNeedsZwiftApp('0.9')).toBe(false)
  })

  it('does not warn about firmware it cannot read', () => {
    expect(firmwareNeedsZwiftApp(undefined)).toBe(false)
    expect(firmwareNeedsZwiftApp('beta')).toBe(false)
  })

  it('reads the revision string from its bytes', () => {
    expect(firmwareOfBytes([0x31, 0x2e, 0x33, 0x2e, 0x31, 0x00])).toBe('1.3.1')
    expect(firmwareOfBytes([])).toBeUndefined()
  })

  it('says what the rider does about it', () => {
    expect(needsZwiftAppNote).toBe('Needs the Zwift app to connect it about once a day')
  })
})
