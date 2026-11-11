import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { HAMMY_APP_STORE_URL, HAMMY_LINK_README, HAMMY_LINK_SETTINGS, HOW_TO_CONNECT_AI_URL, HOW_TO_RESTORE_URL, HOW_TO_UPDATE_URL, RELEASES_URL, RELEASES_URL_PREFIX } from './links'

const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8')

describe('the paid-app links', () => {
  it('point at the app’s page on the App Store, one constant for each place', () => {
    expect(HAMMY_APP_STORE_URL).toBe('https://apps.apple.com/app/id6820151693')
    for (const link of [HAMMY_LINK_README, HAMMY_LINK_SETTINGS]) {
      const url = new URL(link)
      expect(url.origin).toBe('https://apps.apple.com')
      expect(url.pathname).toBe('/app/id6820151693')
    }
  })

  it('may carry a campaign name for their own place and no other query', () => {
    for (const [link, campaign] of [[HAMMY_LINK_README, 'openhammy-readme'], [HAMMY_LINK_SETTINGS, 'openhammy-settings']] as const) {
      const { searchParams } = new URL(link)
      const names = [...searchParams.keys()].sort()
      expect(names.every((name) => name === 'pt' || name === 'ct')).toBe(true)
      if (searchParams.has('ct')) expect(searchParams.get('ct')).toBe(campaign)
    }
  })

  it('are the ones the README uses: its line, and every other App Store link in it', () => {
    expect(readme).toContain(`Don't want to self-host? [Hammy does it all for you](${HAMMY_LINK_README})`)
    const found = [...readme.matchAll(/https:\/\/apps\.apple\.com\/[^\s)"'<>]+/gu)].map((match) => match[0])
    expect(found.length).toBeGreaterThanOrEqual(2)
    for (const link of found) expect(link).toBe(HAMMY_LINK_README)
  })
})

describe('the release links', () => {
  it('are on this project’s GitHub page', () => {
    for (const link of [RELEASES_URL, HOW_TO_UPDATE_URL, HOW_TO_RESTORE_URL, HOW_TO_CONNECT_AI_URL]) expect(link.startsWith(RELEASES_URL_PREFIX)).toBe(true)
    expect(HOW_TO_RESTORE_URL).toMatch(/docs\/backup-and-restore\.md$/u)
    expect(HOW_TO_CONNECT_AI_URL).toMatch(/docs\/ai\.md$/u)
  })
})
