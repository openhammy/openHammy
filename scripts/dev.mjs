// `npm run dev`: starts the server (http://127.0.0.1:8080, data in apps/server/data) and the web client
// (http://127.0.0.1:5173, which forwards /api to the server) together, so the client has something to talk to.
// Open the client's address. Stop both with Ctrl+C; if one of them stops, the other is stopped too.
//
// To run only one of them: `npm run dev:server` or `npm run dev:web`.
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

const parts = [
  { name: 'server', workspace: '@openhammy/server' },
  { name: 'web   ', workspace: '@openhammy/web' },
]

/** Writes each complete line of a stream with the part's name in front, so the two logs can be told apart. */
function prefixed(stream, out, name) {
  let rest = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) out.write(`[${name}] ${line}\n`)
  })
  stream.on('end', () => {
    if (rest !== '') out.write(`[${name}] ${rest}\n`)
  })
}

const children = parts.map(({ name, workspace }) => {
  const child = spawn(npm, ['run', 'dev', '--workspace', workspace], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    env: { ...process.env, FORCE_COLOR: process.env.FORCE_COLOR ?? '1' },
  })
  prefixed(child.stdout, process.stdout, name)
  prefixed(child.stderr, process.stderr, name)
  return { name, child }
})

let stopping = false
function stopAll(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const { child } of children) if (child.exitCode === null) child.kill('SIGTERM')
}

for (const { name, child } of children) {
  child.on('error', (error) => {
    console.error(`[${name.trim()}] could not start: ${error.message}`)
    stopAll(1)
  })
  child.on('exit', (code) => {
    if (!stopping) console.error(`[${name.trim()}] stopped${code === null ? '' : ` with code ${code}`}; stopping the other one too.`)
    stopAll(code ?? 1)
  })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stopAll(0))

console.log('Starting the server (http://127.0.0.1:8080) and the web client. Open http://127.0.0.1:5173 once both say they are ready. Ctrl+C stops both.')
