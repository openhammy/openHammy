import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const bundle = join(root, 'apps/server/dist/openhammy.mjs')
const webApp = join(root, 'apps/web/dist/index.html')

export interface RunningServer {
  /** Where the browser reaches it, such as http://127.0.0.1:41234 */
  readonly origin: string
  stop(): Promise<void>
}

/**
 * Starts the server the way the Docker image does: the bundle `npm run build` makes, serving the
 * built web app, with its data in a new empty folder. Not the dev server and not an in-process copy.
 * `settings` are extra environment variables, such as the ones docker/compose.yaml passes.
 */
export async function startBuiltServer(settings: Readonly<Record<string, string>> = {}): Promise<RunningServer> {
  for (const file of [bundle, webApp]) {
    if (!existsSync(file)) throw new Error(`${file} does not exist. Run "npm run build" first: the end-to-end tests use the built server and web app.`)
  }
  const dataDir = mkdtempSync(join(tmpdir(), 'openhammy-e2e-'))
  const child: ChildProcess = spawn(process.execPath, [bundle], {
    cwd: root,
    // Port 0 lets the system pick a free one; the server prints the one it got.
    env: { ...process.env, OPENHAMMY_DATA_DIR: dataDir, OPENHAMMY_WEB_DIR: join(root, 'apps/web/dist'), HOST: '127.0.0.1', PORT: '0', ...settings },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  let output = ''
  const origin = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The server did not start within 20 seconds. Its output:\n${output}`)), 20_000)
    const read = (chunk: Buffer): void => {
      output += chunk.toString()
      const match = /listening on (http:\/\/\S+)/u.exec(output)
      if (match?.[1] !== undefined) {
        clearTimeout(timer)
        resolve(match[1])
      }
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`The server exited with code ${String(code)}. Its output:\n${output}`))
    })
  })
  return {
    origin,
    async stop() {
      child.kill('SIGTERM')
      await exited
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}
