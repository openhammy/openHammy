import { describe, expect, it } from 'vitest'
import { configFromEnv } from '../src/config'

describe('trusted proxies from the environment', () => {
  it('trusts loopback when the variable is not set', () => {
    expect(configFromEnv({}).trustedProxies).toEqual(['loopback'])
  })

  it('trusts nobody when the variable is set but empty, as the compose file does', () => {
    expect(configFromEnv({ OPENHAMMY_TRUSTED_PROXIES: '' }).trustedProxies).toEqual([])
  })

  it('reads a comma-separated list', () => {
    expect(configFromEnv({ OPENHAMMY_TRUSTED_PROXIES: ' 10.0.0.1 , loopback ' }).trustedProxies).toEqual(['10.0.0.1', 'loopback'])
  })
})
