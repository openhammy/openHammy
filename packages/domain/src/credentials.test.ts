import { describe, expect, it } from 'vitest'
import { CredentialError, requirePassword, validateNewPassword } from './credentials'

describe('validateNewPassword', () => {
  it('accepts eight characters', () => {
    expect(() => validateNewPassword('12345678')).not.toThrow()
  })

  it('refuses fewer than eight characters', () => {
    expect(() => validateNewPassword('1234567')).toThrowError('Use a password of at least 8 characters.')
  })

  it('counts an emoji as one character', () => {
    expect(() => validateNewPassword('😀'.repeat(7))).toThrow(CredentialError)
    expect(() => validateNewPassword('😀'.repeat(8))).not.toThrow()
  })

  it('refuses more than 256 bytes', () => {
    expect(() => validateNewPassword('a'.repeat(256))).not.toThrow()
    expect(() => validateNewPassword('a'.repeat(257))).toThrowError(/at most 256 bytes/u)
  })

  it('does not trim: spaces count', () => {
    expect(() => validateNewPassword('        ')).not.toThrow()
  })
})

describe('requirePassword', () => {
  it('only needs something to send', () => {
    expect(() => requirePassword('x')).not.toThrow()
    expect(() => requirePassword('')).toThrowError('Enter the household password.')
  })
})
