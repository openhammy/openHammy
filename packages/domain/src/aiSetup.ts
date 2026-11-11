// How to connect each AI app to openHammy's /mcp: the command or configuration to paste, with the
// address and the token written in. Settings ("Set up in…") copies these, and a test keeps them equal to
// the blocks in docs/ai.md, so the page and the screen cannot disagree.

export type AiApp = 'claude-code' | 'codex' | 'cursor' | 'vscode' | 'kimi-code' | 'lm-studio' | 'claude-desktop'

export interface AiAppInfo {
  readonly id: AiApp
  readonly name: string
}

/** The AI apps that can connect, in the order Settings lists them. */
export const AI_APPS: readonly AiAppInfo[] = [
  { id: 'claude-code', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'cursor', name: 'Cursor' },
  { id: 'vscode', name: 'VS Code' },
  { id: 'kimi-code', name: 'Kimi Code' },
  { id: 'lm-studio', name: 'LM Studio' },
  { id: 'claude-desktop', name: 'Claude Desktop' },
]

export interface AiSnippet {
  /** What this part is, when an app needs more than one (a file and a variable). */
  readonly label?: string
  readonly language: 'sh' | 'json' | 'toml'
  readonly text: string
}

export interface AiSetup {
  /** One line: where the snippets go. */
  readonly hint: string
  readonly snippets: readonly AiSnippet[]
}

export interface AiSetupInput {
  /** The address of /mcp the AI app will use, such as `http://127.0.0.1:8080/mcp`. */
  readonly address: string
  /** The token (`ohm_…`). */
  readonly token: string
}

const serversJson = (key: string, server: Record<string, unknown>): string => JSON.stringify({ [key]: { openhammy: server } }, null, 2)

const bearer = (token: string): string => `Bearer ${token}`

/** The usual shape: a URL and an Authorization header, under `mcpServers`. */
const urlServer = ({ address, token }: AiSetupInput): Record<string, unknown> => ({ url: address, headers: { Authorization: bearer(token) } })

// JSON.stringify spreads an object over lines; the docs keep a one-line header object, so it is written out by hand.
function inline(text: string): string {
  return text.replace(/"headers": \{\s+"Authorization": ("[^"]*")\s+\}/u, '"headers": { "Authorization": $1 }')
}

/** The command or configuration for one AI app, with the address and token in it. */
export function aiSetupSnippets(app: AiApp, input: AiSetupInput): AiSetup {
  const { address, token } = input
  switch (app) {
    case 'claude-code':
      return {
        hint: 'Run this in Terminal.',
        snippets: [{ language: 'sh', text: `claude mcp add --transport http openhammy ${address} \\\n  --header "Authorization: ${bearer(token)}"` }],
      }
    case 'codex':
      return {
        hint: 'Add the first part to ~/.codex/config.toml, and set the variable where you start Codex.',
        snippets: [
          { label: '~/.codex/config.toml', language: 'toml', text: `[mcp_servers.openhammy]\nurl = "${address}"\nbearer_token_env_var = "OPENHAMMY_TOKEN"` },
          { label: 'Where you start Codex', language: 'sh', text: `export OPENHAMMY_TOKEN=${token}` },
        ],
      }
    case 'cursor':
      return { hint: 'Add to ~/.cursor/mcp.json (or .cursor/mcp.json in a project).', snippets: [{ language: 'json', text: inline(serversJson('mcpServers', urlServer(input))) }] }
    case 'vscode':
      return {
        hint: 'Add to .vscode/mcp.json, or open MCP: Open User Configuration from the command palette.',
        snippets: [{ language: 'json', text: inline(serversJson('servers', { type: 'http', ...urlServer(input) })) }],
      }
    case 'kimi-code':
      return { hint: 'Add to ~/.kimi-code/mcp.json.', snippets: [{ language: 'json', text: inline(serversJson('mcpServers', urlServer(input))) }] }
    case 'lm-studio':
      return { hint: 'In the Program tab choose Install › Edit mcp.json, and add this.', snippets: [{ language: 'json', text: inline(serversJson('mcpServers', urlServer(input))) }] }
    case 'claude-desktop':
      return {
        hint: 'Open Settings › Developer › Edit Config and add this. Needs Node.js. Then quit and start Claude Desktop again.',
        snippets: [
          {
            language: 'json',
            text: [
              '{',
              '  "mcpServers": {',
              '    "openhammy": {',
              '      "command": "npx",',
              `      "args": ["mcp-remote", ${JSON.stringify(address)}, "--header", "Authorization:\${OPENHAMMY_AUTH}"],`,
              `      "env": { "OPENHAMMY_AUTH": ${JSON.stringify(bearer(token))} }`,
              '    }',
              '  }',
              '}',
            ].join('\n'),
          },
        ],
      }
  }
}

// MARK: Addresses

export interface McpAddress {
  readonly url: string
  readonly label: string
}

export const ADDRESS_LABEL_ON_THIS_COMPUTER = 'AI app on the computer that runs openHammy'
export const ADDRESS_LABEL_ON_ANOTHER_COMPUTER = 'AI app on another computer'

/** Whether a page's origin is this computer's own (`localhost`, `127.0.0.1`, `::1`). */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const host = new URL(origin).hostname
    return host === 'localhost' || host.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/u.test(host) || host === '[::1]' || host === '::1'
  } catch {
    return false
  }
}

/**
 * The addresses to offer for /mcp, the one this page was opened at first. A page opened on the computer
 * that runs openHammy gives that address, and the Tailscale (HTTPS) address the server knows for an AI app
 * on another computer. A page opened at an HTTPS address gives that one for another computer, and the
 * server's own `http://127.0.0.1:<port>/mcp` for an AI app on the computer that runs openHammy.
 */
export function mcpAddresses(input: { pageOrigin: string; local: string | null; remote: readonly string[] }): McpAddress[] {
  const here: McpAddress = {
    url: `${input.pageOrigin}/mcp`,
    label: isLoopbackOrigin(input.pageOrigin) ? ADDRESS_LABEL_ON_THIS_COMPUTER : ADDRESS_LABEL_ON_ANOTHER_COMPUTER,
  }
  // A page on this computer already is the address for this computer.
  const others: McpAddress[] = [
    ...(input.local === null || isLoopbackOrigin(input.pageOrigin) ? [] : [{ url: input.local, label: ADDRESS_LABEL_ON_THIS_COMPUTER }]),
    ...input.remote.map((url) => ({ url, label: ADDRESS_LABEL_ON_ANOTHER_COMPUTER })),
  ]
  const seen = new Set<string>()
  return [here, ...others].filter((address) => {
    if (seen.has(address.url)) return false
    seen.add(address.url)
    return true
  })
}
