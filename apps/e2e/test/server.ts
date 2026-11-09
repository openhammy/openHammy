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
  /** Stops the process and keeps the data folder: the server is "down", as when the machine is off or Tailscale is. */
  interrupt(): Promise<void>
  /** Starts it again on the same address with the same data folder. */
  resume(): Promise<void>
  /** Stops it for good and removes the data folder. */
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
  let child: ChildProcess | null = null
  let exited: Promise<void> = Promise.resolve()

  /** Starts the process on `port` (0 lets the system pick a free one) and returns the address it printed. */
  const launch = async (port: string): Promise<string> => {
    const process_: ChildProcess = spawn(process.execPath, [bundle], {
      cwd: root,
      env: { ...process.env, OPENHAMMY_DATA_DIR: dataDir, OPENHAMMY_WEB_DIR: join(root, 'apps/web/dist'), HOST: '127.0.0.1', PORT: port, ...settings },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child = process_
    exited = new Promise<void>((resolve) => process_.once('exit', () => resolve()))
    let output = ''
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`The server did not start within 20 seconds. Its output:\n${output}`)), 20_000)
      const read = (chunk: Buffer): void => {
        output += chunk.toString()
        const match = /listening on (http:\/\/\S+)/u.exec(output)
        if (match?.[1] !== undefined) {
          clearTimeout(timer)
          resolve(match[1])
        }
      }
      process_.stdout?.on('data', read)
      process_.stderr?.on('data', read)
      process_.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`The server exited with code ${String(code)}. Its output:\n${output}`))
      })
    })
  }
  const interrupt = async (): Promise<void> => {
    child?.kill('SIGTERM')
    await exited
    child = null
  }

  const origin = await launch('0')
  return {
    origin,
    interrupt,
    async resume() {
      if (child !== null) return
      await launch(new URL(origin).port)
    },
    async stop() {
      await interrupt()
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}
