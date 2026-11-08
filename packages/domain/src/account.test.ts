import { describe, expect, it } from 'vitest'
import { initial, selectRider } from './account'
import type { Rider } from './riders'

const anna: Rider = { id: 'a', slot: 1, name: 'Anna' }
const ben: Rider = { id: 'b', slot: 2, name: 'Ben' }

describe('selectRider', () => {
  it('asks for the first rider when the account has none', () => {
    expect(selectRider([], null)).toEqual({ kind: 'createFirst' })
  })

  it('goes straight in with one rider, whatever was remembered', () => {
    expect(selectRider([anna], null)).toEqual({ kind: 'ready', riders: [anna], active: anna })
    expect(selectRider([anna], 'gone')).toEqual({ kind: 'ready', riders: [anna], active: anna })
    expect(selectRider([anna], 'a', true)).toEqual({ kind: 'ready', riders: [anna], active: anna })
  })

  it('asks "Who’s riding?" with two riders and nothing remembered', () => {
    expect(selectRider([ben, anna], null)).toEqual({
      kind: 'choose',
      riders: [anna, ben],
      preselected: null,
    })
  })

  it('asks again when the remembered rider no longer exists', () => {
    expect(selectRider([anna, ben], 'gone')).toMatchObject({ kind: 'choose', preselected: null })
  })

  it('uses the remembered rider on a reload', () => {
    expect(selectRider([anna, ben], 'b')).toEqual({ kind: 'ready', riders: [anna, ben], active: ben })
  })

  it('asks after a fresh sign-in, with the remembered rider preselected', () => {
    expect(selectRider([anna, ben], 'b', true)).toEqual({
      kind: 'choose',
      riders: [anna, ben],
      preselected: 'b',
    })
  })
})

describe('initial', () => {
  it('upper-cases the first character', () => {
    expect(initial('  anna')).toBe('A')
    expect(initial('😀 rider')).toBe('😀')
  })

  it('has a fallback for a blank name', () => {
    expect(initial('  ')).toBe('?')
  })
})
