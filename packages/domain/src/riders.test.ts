import { describe, expect, it } from 'vitest'
import {
  type Rider,
  RiderError,
  canAddRider,
  checkedName,
  freeSlot,
  newRider,
  nameKey,
  riderFromRow,
  sortedBySlot,
  validatedName,
} from './riders'

const anna: Rider = { id: 'a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'b', slot: 2, name: 'Ben' }

describe('validatedName', () => {
  it('trims', () => {
    expect(validatedName('  Anna \n')).toBe('Anna')
  })

  it('refuses a blank name', () => {
    expect(() => validatedName('   ')).toThrowError('A rider needs a name.')
  })

  it('allows 40 code points and refuses 41', () => {
    expect(validatedName('a'.repeat(40))).toHaveLength(40)
    expect(() => validatedName('a'.repeat(41))).toThrowError(RiderError)
  })

  it('counts code points the way the database does, so an emoji is one', () => {
    expect(() => validatedName('😀'.repeat(40))).not.toThrow()
    expect(() => validatedName('😀'.repeat(41))).toThrow(RiderError)
  })

  it('counts a decomposed accent as more than one, as the message warns', () => {
    expect(() => validatedName('é'.repeat(21))).toThrow(RiderError)
  })
})

describe('checkedName', () => {
  it('refuses another rider’s name, ignoring case and accents', () => {
    const riders: Rider[] = [{ id: 'a', slot: 1, name: 'José' }]
    expect(() => checkedName('jose', riders)).toThrowError('Another rider already has that name.')
    expect(() => checkedName('JOSÉ', riders)).toThrow(RiderError)
  })

  it('lets a rider keep their own name when renaming', () => {
    expect(checkedName('Anna', [anna, ben], 'a')).toBe('Anna')
  })

  it('compares names through nameKey', () => {
    expect(nameKey('ÀnnA')).toBe(nameKey('anna'))
  })
})

const full: Rider[] = ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((slot) => ({ id: `rider-${slot}`, slot, name: `Rider number ${slot}` }))

describe('slots', () => {
  it('takes the lowest free slot', () => {
    expect(freeSlot([])).toBe(1)
    expect(freeSlot([anna])).toBe(2)
    expect(freeSlot([ben])).toBe(1)
    expect(freeSlot([anna, ben])).toBe(3)
    expect(freeSlot(full)).toBeNull()
  })

  it('allows at most eight riders', () => {
    expect(canAddRider([anna, ben])).toBe(true)
    expect(canAddRider(full.slice(0, 7))).toBe(true)
    expect(canAddRider(full)).toBe(false)
  })

  it('builds a new rider in the free slot and refuses a ninth', () => {
    expect(newRider(' Cleo ', [anna], 'c')).toEqual({ id: 'c', slot: 2, name: 'Cleo' })
    expect(() => newRider('Cleo', full, 'c')).toThrowError('A household has room for 8 riders, and all are in use.')
  })

  it('sorts by slot without changing the input', () => {
    const riders = [ben, anna]
    expect(sortedBySlot(riders)).toEqual([anna, ben])
    expect(riders).toEqual([ben, anna])
  })
})

describe('riderFromRow', () => {
  it('reads a profiles row', () => {
    expect(riderFromRow({ id: 'x', slot: 2, name: 'Zed', account_id: 'ignored' })).toEqual({
      id: 'x',
      slot: 2,
      name: 'Zed',
    })
  })

  it.each([null, 'row', { id: 1, slot: 1, name: 'x' }, { id: 'x', slot: 9, name: 'x' }, { id: 'x', slot: 0, name: 'x' }, { id: 'x', slot: 1.5, name: 'x' }, { id: 'x', slot: 1 }])(
    'refuses %j',
    (row) => {
      expect(riderFromRow(row)).toBeNull()
    },
  )
})
