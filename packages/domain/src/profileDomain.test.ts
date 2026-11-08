import { describe, expect, it } from 'vitest'
import { figures } from './figures'
import { type FtpEntry, currentFtp, ftpChange, ftpChartEntries, ftpHistory, isSavableFtp } from './ftp'
import { goalsSummary } from './goals'
import { compareTimestamps, dateOf, normalizeTimestamp, timestampOf } from './timestamps'
import { kilogramsFromTyped, wattsPerKilogramText, weightText, wattsPerKilogram } from './weight'
import { zonePercentText, zoneRowTitle, zoneWattsText } from './powerZones'
import { zoneRowWatts, zonesHeader } from './zones'

describe('timestamps', () => {
  it('normalize what Postgres and Swift print to UTC with microseconds', () => {
    expect(normalizeTimestamp('2026-10-08T12:00:00Z')).toBe('2026-10-08T12:00:00.000000Z')
    expect(normalizeTimestamp('2026-10-08T12:00:00+00:00')).toBe('2026-10-08T12:00:00.000000Z')
    expect(normalizeTimestamp('2026-10-08T12:00:00.123456+00:00')).toBe('2026-10-08T12:00:00.123456Z')
    expect(normalizeTimestamp('2026-10-08T14:00:00.5+02:00')).toBe('2026-10-08T12:00:00.500000Z')
    expect(normalizeTimestamp('2026-10-08 12:00:00.1234567+00')).toBe('2026-10-08T12:00:00.123456Z')
    expect(normalizeTimestamp('2026-10-08')).toBeNull()
    expect(normalizeTimestamp('2026-13-40T99:00:00Z')).toBeNull()
  })

  it('round-trip a Date to the millisecond and compare as text', () => {
    const date = new Date('2026-10-08T12:00:00.123Z')
    expect(timestampOf(date)).toBe('2026-10-08T12:00:00.123000Z')
    expect(dateOf('2026-10-08T12:00:00.123456Z').getTime()).toBe(date.getTime())
    expect(compareTimestamps('2026-10-08T12:00:00.000001Z', '2026-10-08T12:00:00.000002Z')).toBeLessThan(0)
  })
})

describe('weight', () => {
  it('reads a typed weight in the rider’s unit, to one decimal, so it reads back as typed', () => {
    expect(kilogramsFromTyped('metric', '72')).toBe(72)
    expect(kilogramsFromTyped('metric', ' 72,5 ')).toBe(72.5)
    expect(kilogramsFromTyped('metric', '72.54')).toBe(72.5)
    const pounds = kilogramsFromTyped('imperial', '158.7')
    expect(pounds).not.toBeNull()
    expect(weightText('imperial', pounds ?? 0, 'en-US')).toBe('158.7 lb')
    expect(kilogramsFromTyped('metric', '')).toBeNull()
    expect(kilogramsFromTyped('metric', '7e1')).toBeNull()
    expect(kilogramsFromTyped('metric', '72.5.1')).toBeNull()
    expect(kilogramsFromTyped('metric', '19')).toBeNull()
    expect(kilogramsFromTyped('metric', '301')).toBeNull()
    expect(kilogramsFromTyped('imperial', '40')).toBeNull()
  })

  it('works out watts per kilo only from real readings', () => {
    expect(wattsPerKilogramText(wattsPerKilogram(250, 68.75) ?? 0, 'en-US')).toBe('3.64')
    expect(wattsPerKilogram(-1, 70)).toBeNull()
    expect(wattsPerKilogram(Number.NaN, 70)).toBeNull()
  })

  it('fills the tiles with what was entered and nothing else', () => {
    expect(figures(250, 68.75, 'metric', 'en-US')).toEqual({ ftp: '250', weight: '68.8', weightUnit: 'kg', wattsPerKilogram: '3.64' })
    expect(figures(250, null, 'metric', 'en-US')).toEqual({ ftp: '250', weight: null, weightUnit: null, wattsPerKilogram: null })
    expect(figures(null, 70, 'imperial', 'en-US').wattsPerKilogram).toBeNull()
  })
})

describe('FTP', () => {
  const entry = (id: string, date: string, watts: number): FtpEntry => ({ id, date: `${date}T12:00:00.000000Z`, watts })
  const entries = [entry('a', '2026-03-01', 200), entry('b', '2026-06-01', 224), entry('c', '2026-06-01', 230), entry('d', '2027-01-01', 260)]

  it('accepts whole watts from 50 to 2000', () => {
    for (const text of ['50', '250', '2000']) expect(isSavableFtp(text)).toBe(true)
    for (const text of ['49', '2001', '', '25.5', '-250', ' 250', 'abc', '1e3']) expect(isSavableFtp(text)).toBe(false)
  })

  it('orders newest first, the later-added entry first on the same date', () => {
    expect(ftpHistory(entries).map((item) => item.id)).toEqual(['d', 'c', 'b', 'a'])
  })

  it('does not let an entry dated later become the current FTP early', () => {
    const now = new Date('2026-10-30T10:00:00Z')
    expect(currentFtp(entries, now)?.watts).toBe(230)
    expect(currentFtp([], now)).toBeNull()
    expect(ftpChartEntries(entries, now).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('says how far FTP moved since the first entry', () => {
    const now = new Date('2026-10-30T10:00:00Z')
    expect(ftpChange(ftpChartEntries(entries, now), 'en-US')).toBe('+30 W since March')
    expect(ftpChange(ftpChartEntries([entries[0] as FtpEntry], now), 'en-US')).toBeNull()
    expect(ftpChange([entry('x', '2026-03-01', 200), entry('y', '2026-05-01', 200)], 'en-US')).toBeNull()
    expect(ftpChange([entry('x', '2026-03-01', 250), entry('y', '2026-05-01', 240)], 'en-US')).toBe('−10 W since March')
  })
})

describe('power zones', () => {
  it('are the Coggan shares of FTP, to the last whole watt', () => {
    expect(zonePercentText(1)).toBe('0–55%')
    expect(zonePercentText(2)).toBe('56–75%')
    expect(zonePercentText(7)).toBe('above 150%')
    expect(zoneWattsText(1, 250)).toBe('0–137 W')
    expect(zoneWattsText(2, 250)).toBe('138–187 W')
    expect(zoneWattsText(4, 250)).toBe('226–262 W')
    expect(zoneWattsText(7, 250)).toBe('above 375 W')
    expect(zoneRowTitle(2)).toBe('Z2 · Endurance')
    expect(zoneRowWatts(3, null)).toBe('FTP not entered')
    expect(zonesHeader(250)).toBe('Coggan zones · FTP 250 W')
    expect(zonesHeader(null)).toBe('Coggan zones')
    expect(() => zonePercentText(8)).toThrow(RangeError)
  })
})

describe('goals', () => {
  it('are summed up in the order onboarding shows them', () => {
    expect(goalsSummary(['climb_better', 'raise_ftp'])).toBe('Raise my FTP, Climb better')
    expect(goalsSummary([])).toBe('Not set')
  })
})
