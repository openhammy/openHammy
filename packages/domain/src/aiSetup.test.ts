import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ADDRESS_LABEL_ON_ANOTHER_COMPUTER, ADDRESS_LABEL_ON_THIS_COMPUTER, AI_APPS, aiSetupSnippets, isLoopbackOrigin, mcpAddresses } from './aiSetup'

const PLACEHOLDERS = { address: 'http://127.0.0.1:8080/mcp', token: 'ohm_YOUR_TOKEN' }

describe('the setup text for each AI app', () => {
  it('lists the seven apps Settings offers', () => {
    expect(AI_APPS.map((app) => app.name)).toEqual(['Claude Code', 'Codex', 'Cursor', 'VS Code', 'Kimi Code', 'LM Studio', 'Claude Desktop'])
  })

  it('writes the address and the token into every snippet, with a one-line hint', () => {
    const input = { address: 'https://openhammy.example.ts.net/mcp', token: 'ohm_abcDEF123' }
    for (const app of AI_APPS) {
      const setup = aiSetupSnippets(app.id, input)
      const all = setup.snippets.map((snippet) => snippet.text).join('\n')
      expect(all, app.name).toContain(input.address)
      expect(all, app.name).toContain(input.token)
      expect(setup.hint, app.name).not.toMatch(/\n/u)
      expect(setup.hint.length, app.name).toBeGreaterThan(10)
    }
  })

  it('keeps the token out of the Codex file, which reads it from a variable', () => {
    const [file, variable] = aiSetupSnippets('codex', { address: 'http://127.0.0.1:8080/mcp', token: 'ohm_abc' }).snippets
    expect(file!.text).not.toContain('ohm_abc')
    expect(variable!.text).toBe('export OPENHAMMY_TOKEN=ohm_abc')
  })

  it('writes JSON that parses', () => {
    for (const app of AI_APPS) {
      for (const snippet of aiSetupSnippets(app.id, PLACEHOLDERS).snippets) {
        if (snippet.language === 'json') expect(() => JSON.parse(snippet.text), app.name).not.toThrow()
      }
    }
  })

  // docs/ai.md is what a person reads on GitHub; Settings copies the same text. If one changes, the test names the app.
  it('is the text docs/ai.md shows, with the placeholder address and token', () => {
    const docs = readFileSync(new URL('../../../docs/ai.md', import.meta.url), 'utf8')
    const blocks = [...docs.matchAll(/^```[a-z]*\n([\s\S]*?)\n```$/gmu)].map((match) => match[1])
    for (const app of AI_APPS) {
      for (const snippet of aiSetupSnippets(app.id, PLACEHOLDERS).snippets) {
        expect(blocks, `${app.name} in docs/ai.md`).toContain(snippet.text)
      }
    }
  })
})

describe('the addresses offered for /mcp', () => {
  const tailscale = 'https://openhammy.example.ts.net'

  it('knows this computer’s own addresses', () => {
    for (const origin of ['http://127.0.0.1:8080', 'http://localhost:5173', 'http://127.0.0.2:1', 'http://[::1]:8080']) expect(isLoopbackOrigin(origin), origin).toBe(true)
    for (const origin of [tailscale, 'http://192.168.1.5:8080', 'http://openhammy:8080', 'not an address']) expect(isLoopbackOrigin(origin), origin).toBe(false)
  })

  it('on this computer: the address in use, then the Tailscale address when the server knows it', () => {
    expect(mcpAddresses({ pageOrigin: 'http://127.0.0.1:8080', local: 'http://127.0.0.1:8080/mcp', remote: [] })).toEqual([{ url: 'http://127.0.0.1:8080/mcp', label: ADDRESS_LABEL_ON_THIS_COMPUTER }])
    expect(mcpAddresses({ pageOrigin: 'http://127.0.0.1:8080', local: 'http://127.0.0.1:8080/mcp', remote: [`${tailscale}/mcp`] })).toEqual([
      { url: 'http://127.0.0.1:8080/mcp', label: ADDRESS_LABEL_ON_THIS_COMPUTER },
      { url: `${tailscale}/mcp`, label: ADDRESS_LABEL_ON_ANOTHER_COMPUTER },
    ])
  })

  it('on the Tailscale address: that one for another computer, then the one on the computer that runs openHammy', () => {
    expect(mcpAddresses({ pageOrigin: tailscale, local: 'http://127.0.0.1:8081/mcp', remote: [`${tailscale}/mcp`] })).toEqual([
      { url: `${tailscale}/mcp`, label: ADDRESS_LABEL_ON_ANOTHER_COMPUTER },
      { url: 'http://127.0.0.1:8081/mcp', label: ADDRESS_LABEL_ON_THIS_COMPUTER },
    ])
  })

  it('offers only the address in use when the server knows no other', () => {
    expect(mcpAddresses({ pageOrigin: tailscale, local: null, remote: [] })).toEqual([{ url: `${tailscale}/mcp`, label: ADDRESS_LABEL_ON_ANOTHER_COMPUTER }])
  })
})
