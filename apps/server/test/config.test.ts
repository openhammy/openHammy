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

describe('the server’s own origin from the environment', () => {
  it('is empty when the variable is not set or empty, as in the compose file without a value', () => {
    expect(configFromEnv({}).allowedOrigins).toEqual([])
    expect(configFromEnv({ OPENHAMMY_ORIGIN: '' }).allowedOrigins).toEqual([])
  })

  it('writes an address the way a browser sends it in the Origin header', () => {
    expect(configFromEnv({ OPENHAMMY_ORIGIN: 'https://OpenHammy.Example.ts.net/' }).allowedOrigins).toEqual(['https://openhammy.example.ts.net'])
    expect(configFromEnv({ OPENHAMMY_ORIGIN: 'https://openhammy.example.ts.net:443/some/path' }).allowedOrigins).toEqual(['https://openhammy.example.ts.net'])
    expect(configFromEnv({ OPENHAMMY_ORIGIN: 'http://127.0.0.1:8080' }).allowedOrigins).toEqual(['http://127.0.0.1:8080'])
  })

  it('reads a comma-separated list', () => {
    expect(configFromEnv({ OPENHAMMY_ORIGIN: ' https://a.example.ts.net , https://b.example.ts.net/ ' }).allowedOrigins).toEqual(['https://a.example.ts.net', 'https://b.example.ts.net'])
  })

  it.each(['openhammy.example.ts.net', '//openhammy.example.ts.net', 'ftp://openhammy.example.ts.net', 'https://'])('refuses %s, which no browser would ever send', (value) => {
    expect(() => configFromEnv({ OPENHAMMY_ORIGIN: value })).toThrow(/OPENHAMMY_ORIGIN/u)
  })
})

describe('the port on the computer that runs openHammy', () => {
  it('is the published port compose passes in, else the port the server listens on', () => {
    expect(configFromEnv({}).localPort).toBe(8080)
    expect(configFromEnv({ PORT: '9000' }).localPort).toBe(9000)
    expect(configFromEnv({ PORT: '8080', OPENHAMMY_PORT: '8081' }).localPort).toBe(8081)
  })

  it.each(['', 'abc', '0', '70000', '80.5'])('ignores OPENHAMMY_PORT=%j, which is no port to publish', (value) => {
    expect(configFromEnv({ PORT: '8080', OPENHAMMY_PORT: value }).localPort).toBe(8080)
  })
})

describe('where Strava is', () => {
  it('is strava.com unless a test points it at a stand-in', () => {
    expect(configFromEnv({}).stravaUrl).toBe('https://www.strava.com')
    expect(configFromEnv({ OPENHAMMY_STRAVA_URL: '' }).stravaUrl).toBe('https://www.strava.com')
    expect(configFromEnv({ OPENHAMMY_STRAVA_URL: 'http://127.0.0.1:9999/' }).stravaUrl).toBe('http://127.0.0.1:9999')
  })

  it.each(['www.strava.com', 'ftp://strava.test'])('refuses %s', (value) => {
    expect(() => configFromEnv({ OPENHAMMY_STRAVA_URL: value })).toThrow(/OPENHAMMY_STRAVA_URL/u)
  })
})

describe('where intervals.icu is', () => {
  it('is intervals.icu unless a test points it at a stand-in', () => {
    expect(configFromEnv({}).intervalsUrl).toBe('https://intervals.icu')
    expect(configFromEnv({ OPENHAMMY_INTERVALS_URL: '' }).intervalsUrl).toBe('https://intervals.icu')
    expect(configFromEnv({ OPENHAMMY_INTERVALS_URL: 'http://127.0.0.1:9999/' }).intervalsUrl).toBe('http://127.0.0.1:9999')
  })

  it.each(['intervals.icu', 'ftp://intervals.test'])('refuses %s', (value) => {
    expect(() => configFromEnv({ OPENHAMMY_INTERVALS_URL: value })).toThrow(/OPENHAMMY_INTERVALS_URL/u)
  })
})
