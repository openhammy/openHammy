// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { type DeviceStore, readKeepScreenAwake, writeKeepScreenAwake } from './deviceSettings'

const store = (): DeviceStore & { values: Map<string, string> } => {
  const values = new Map<string, string>()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) }
}

afterEach(() => localStorage.clear())

describe('the settings of this device', () => {
  it('keeps the screen awake unless it was turned off', () => {
    const device = store()
    expect(readKeepScreenAwake(device)).toBe(true)
    device.setItem('openhammy.keepScreenAwake', 'off')
    expect(readKeepScreenAwake(device)).toBe(false)
    device.setItem('openhammy.keepScreenAwake', 'on')
    expect(readKeepScreenAwake(device)).toBe(true)
    device.setItem('openhammy.keepScreenAwake', 'something else')
    expect(readKeepScreenAwake(device)).toBe(true)
  })

  it('writes the choice to this browser’s storage', () => {
    writeKeepScreenAwake(false)
    expect(localStorage.getItem('openhammy.keepScreenAwake')).toBe('off')
    expect(readKeepScreenAwake()).toBe(false)
    writeKeepScreenAwake(true)
    expect(readKeepScreenAwake()).toBe(true)
  })

  it('stays on, and does not fail, where storage is blocked', () => {
    const blocked: DeviceStore = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(readKeepScreenAwake(blocked)).toBe(true)
    expect(() => writeKeepScreenAwake(false, blocked)).not.toThrow()
  })
})
