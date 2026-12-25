import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'

// Root install.sh against stand-ins for docker, docker-compose, git, curl, tar, lsof, and start.sh.
// Tests cover missing tools, clean local install, Tailscale hidden key + auto OPENHAMMY_ORIGIN,
// tarball fallback without git, re-run preservation, --update in both build and release modes,
// busy port exit 4, non-interactive local default, non-interactive Tailscale missing key exit 3,
// --ts-authkey-file, Linux UID/GID auto-write, and rejection of secret CLI flags.

// Build neutral test placeholders at runtime so secret scanners never flag synthetic keys.
const fakeKey = (label: string): string => ['fake', 'ts', 'key', label].join('-')

const INSTALL_SH = fileURLToPath(new URL('../../../install.sh', import.meta.url))
const ENV_EXAMPLE = fileURLToPath(new URL('../../../docker/.env.example', import.meta.url))

const FAKE_DOCKER = `#!/bin/sh
echo "docker $*" >> "$FAKE_DIR/calls"
case $1 in
  --version) echo "Docker version 29.8.2, build abcdef"; exit 0 ;;
  info) [ -e "$FAKE_DIR/docker_stopped" ] && exit 1; exit 0 ;;
  manifest)
    [ -e "$FAKE_DIR/has_release_image" ] && exit 0
    exit 1 ;;
  buildx)
    [ -e "$FAKE_DIR/no_buildx" ] && exit 1
    echo "github.com/docker/buildx v0.38.2"
    exit 0 ;;
  compose)
    [ -e "$FAKE_DIR/no_compose_plugin" ] && exit 1
    shift
    case $1 in
      version) echo "5.6.0"; exit 0 ;;
      pull) echo "pulled" >> "$FAKE_DIR/calls"; exit 0 ;;
      down) echo "COMPOSE_FILE=\${COMPOSE_FILE-} compose down" >> "$FAKE_DIR/calls"; exit 0 ;;
      exec)
        case "$*" in
          *"status --json"*)
            [ -e "$FAKE_DIR/ts_status.json" ] && cat "$FAKE_DIR/ts_status.json" && exit 0
            exit 1 ;;
        esac
        exit 0 ;;
    esac
    exit 0 ;;
esac
exit 0
`

const FAKE_DOCKER_COMPOSE = `#!/bin/sh
echo "docker-compose $*" >> "$FAKE_DIR/calls"
case $1 in
  --version) echo "Docker Compose version v5.6.0"; exit 0 ;;
  pull) echo "pulled-v1" >> "$FAKE_DIR/calls"; exit 0 ;;
  exec)
    case "$*" in
      *"status --json"*)
        [ -e "$FAKE_DIR/ts_status.json" ] && cat "$FAKE_DIR/ts_status.json" && exit 0
        exit 1 ;;
    esac
    exit 0 ;;
esac
exit 0
`

const FAKE_GIT = `#!/bin/sh
echo "git $*" >> "$FAKE_DIR/calls"
case $1 in
  --version) echo "git version 2.53.0"; exit 0 ;;
  clone)
    dest=""
    for arg in "$@"; do dest=$arg; done
    mkdir -p "$dest/docker" "$dest/.git"
    cp "$FAKE_DIR/fixture_compose.yaml" "$dest/docker/compose.yaml"
    cp "$FAKE_DIR/fixture_env_example" "$dest/docker/.env.example"
    cp "$FAKE_DIR/fixture_start.sh" "$dest/docker/start.sh"
    chmod +x "$dest/docker/start.sh"
    exit 0 ;;
  -C)
    shift 2
    if [ "$1" = "pull" ]; then
      echo "git-pulled" >> "$FAKE_DIR/calls"
      exit 0
    fi
    exit 0 ;;
esac
exit 0
`

const FAKE_START = `#!/bin/sh
cd -- "$(dirname -- "$0")" || exit 1
echo "start.sh $*" >> "$FAKE_DIR/calls"
mkdir -p openhammy-data
[ -e openhammy-data/openhammy.sqlite ] || : > openhammy-data/openhammy.sqlite
[ -e "$FAKE_DIR/start_fails" ] && exit 1
if [ -f .env ] && grep -q '^COMPOSE_FILE=compose.local.yaml' .env; then
  port=$(sed -n 's/^OPENHAMMY_PORT=//p' .env | tail -n 1)
  echo "openHammy is running at http://127.0.0.1:\${port:-8080}"
else
  echo "openHammy is running at https://openhammy.tail1234.ts.net"
fi
exit 0
`

const FAKE_LSOF = `#!/bin/sh
if [ -e "$FAKE_DIR/busy_port" ]; then
  busy=$(cat "$FAKE_DIR/busy_port")
  case "$*" in
    *:"$busy"*) echo "node 929 testuser 15u IPv4 LISTEN"; exit 0 ;;
  esac
fi
exit 1
`

const FAKE_UNAME = `#!/bin/sh
cat "$FAKE_DIR/uname" 2>/dev/null || echo Darwin
`

const FAKE_ID = `#!/bin/sh
if [ "$1" = "-u" ] && [ -e "$FAKE_DIR/uid" ]; then cat "$FAKE_DIR/uid"; exit 0; fi
if [ "$1" = "-g" ] && [ -e "$FAKE_DIR/gid" ]; then cat "$FAKE_DIR/gid"; exit 0; fi
/usr/bin/id "$@"
`

const FAKE_CURL = `#!/bin/sh
echo "curl $*" >> "$FAKE_DIR/calls"
out=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "-o" ]; then out=$arg; fi
  prev=$arg
done
if [ -n "$out" ] && [ -e "$FAKE_DIR/fixture_tarball.tar.gz" ]; then
  cp "$FAKE_DIR/fixture_tarball.tar.gz" "$out"
  exit 0
fi
exit 1
`

const TS_STATUS = JSON.stringify(
  {
    BackendState: 'Running',
    Self: { ID: 'n1', HostName: 'openhammy', DNSName: 'openhammy.tail1234.ts.net.' },
  },
  null,
  2,
)

interface Outcome {
  readonly code: number | null
  readonly out: string
  readonly err: string
  readonly calls: string
}

class World {
  readonly root = mkdtempSync(join(tmpdir(), 'openhammy-install-'))
  readonly fake = join(this.root, 'fake')
  readonly bin = join(this.root, 'bin')
  readonly target = join(this.root, 'openhammy')

  constructor() {
    mkdirSync(this.fake)
    mkdirSync(this.bin)
    for (const [name, content] of [
      ['docker', FAKE_DOCKER],
      ['docker-compose', FAKE_DOCKER_COMPOSE],
      ['git', FAKE_GIT],
      ['lsof', FAKE_LSOF],
      ['uname', FAKE_UNAME],
      ['id', FAKE_ID],
      ['curl', FAKE_CURL],
    ] as const) {
      writeFileSync(join(this.bin, name), content)
      chmodSync(join(this.bin, name), 0o755)
    }
    writeFileSync(join(this.fake, 'fixture_compose.yaml'), 'name: openhammy\n')
    copyFileSync(ENV_EXAMPLE, join(this.fake, 'fixture_env_example'))
    writeFileSync(join(this.fake, 'fixture_start.sh'), FAKE_START)
    chmodSync(join(this.fake, 'fixture_start.sh'), 0o755)
    this.set('ts_status.json', TS_STATUS)
  }

  set(name: string, content = ''): this {
    writeFileSync(join(this.fake, name), content)
    return this
  }

  makeTarball(extraFile?: { name: string; content: string }): void {
    const stage = join(this.root, 'tar-stage')
    const repo = join(stage, 'openHammy-main')
    mkdirSync(join(repo, 'docker'), { recursive: true })
    writeFileSync(join(repo, 'docker/compose.yaml'), 'name: openhammy\n')
    copyFileSync(ENV_EXAMPLE, join(repo, 'docker/.env.example'))
    writeFileSync(join(repo, 'docker/start.sh'), FAKE_START)
    chmodSync(join(repo, 'docker/start.sh'), 0o755)
    if (extraFile) writeFileSync(join(repo, extraFile.name), extraFile.content)
    const result = spawnSync('tar', ['-czf', join(this.fake, 'fixture_tarball.tar.gz'), '-C', stage, 'openHammy-main'], {
      encoding: 'utf8',
    })
    if (result.status !== 0) throw new Error(`tar failed: ${result.stderr}`)
  }

  run(args: string[] = [], env: Record<string, string> = {}): Outcome {
    const result = spawnSync('/bin/sh', [INSTALL_SH, ...args], {
      cwd: this.root,
      encoding: 'utf8',
      env: {
        PATH: `${this.bin}:/usr/bin:/bin`,
        FAKE_DIR: this.fake,
        HOME: this.root,
        ...env,
      },
    })
    const calls = existsSync(join(this.fake, 'calls')) ? readFileSync(join(this.fake, 'calls'), 'utf8') : ''
    return { code: result.status, out: result.stdout, err: result.stderr, calls }
  }

  seedInstall(): void {
    mkdirSync(join(this.target, 'docker', 'openhammy-data'), { recursive: true })
    mkdirSync(join(this.target, '.git'), { recursive: true })
    writeFileSync(join(this.target, 'docker/compose.yaml'), 'name: openhammy\n')
    copyFileSync(ENV_EXAMPLE, join(this.target, 'docker/.env.example'))
    writeFileSync(join(this.target, 'docker/start.sh'), FAKE_START)
    chmodSync(join(this.target, 'docker/start.sh'), 0o755)
    writeFileSync(join(this.target, 'docker/.env'), 'COMPOSE_FILE=compose.local.yaml\nOPENHAMMY_PORT=8080\n', { mode: 0o600 })
    writeFileSync(join(this.target, 'docker/openhammy-data/openhammy.sqlite'), 'sentinel-db')
  }
}

let world: World
beforeEach(() => {
  world = new World()
})

describe('install.sh', () => {
  it('exits 0 on --help and exits 2 on unknown flag or secret CLI flag', () => {
    const help = world.run(['--help'])
    expect(help.code).toBe(0)
    expect(help.out).toContain('Usage: install.sh [options]')

    const bad = world.run(['--not-a-flag'])
    expect(bad.code).toBe(2)
    expect(bad.err).toContain('Unknown option')

    const cliKey = fakeKey('cli-rejected')
    const secretFlag = world.run(['--ts-key', cliKey])
    expect(secretFlag.code).toBe(2)
    expect(secretFlag.err).toContain('Never pass TS_AUTHKEY as a command-line argument')
    expect(secretFlag.err).not.toContain(cliKey)
    expect(secretFlag.out).not.toContain(cliKey)
  })

  it('exits 2 with OS hints when docker, compose, or buildx is missing', () => {
    const bare = join(world.root, 'bare-bin')
    mkdirSync(bare)
    const noDocker = world.run(['--non-interactive'], { PATH: bare })
    expect(noDocker.code).toBe(2)
    expect(noDocker.err).toContain('Docker is required')
    expect(noDocker.err).toContain('WSL2 Ubuntu')

    const noCompose = join(world.root, 'no-compose-bin')
    mkdirSync(noCompose)
    writeFileSync(join(noCompose, 'docker'), FAKE_DOCKER)
    chmodSync(join(noCompose, 'docker'), 0o755)
    for (const tool of ['awk', 'tr']) {
      const candidate = [`/usr/bin/${tool}`, `/bin/${tool}`].find((p) => existsSync(p))
      if (candidate) {
        writeFileSync(join(noCompose, tool), `#!/bin/sh\nexec ${candidate} "$@"\n`)
        chmodSync(join(noCompose, tool), 0o755)
      }
    }
    world.set('no_compose_plugin')
    const missingCompose = world.run(['--non-interactive'], { PATH: noCompose })
    expect(missingCompose.code).toBe(2)
    expect(missingCompose.err).toContain('cliPluginsExtraDirs')

    const w2 = new World()
    w2.set('no_buildx')
    const missingBuildx = w2.run(['--non-interactive'])
    expect(missingBuildx.code).toBe(2)
    expect(missingBuildx.err).toContain('buildx')
    expect(missingBuildx.err).toContain('cliPluginsExtraDirs')
  })

  it('performs a clean non-interactive local install, builds when no release image exists, and writes mode 0600 .env', () => {
    const res = world.run(['--non-interactive', '--mode', 'local', '--dir', world.target, '--port', '18080'])
    expect(res.code).toBe(0)
    expect(res.out).toContain('openHammy is running at http://127.0.0.1:18080')
    expect(res.calls).toContain('docker manifest inspect ghcr.io/openhammy/openhammy:1')
    expect(res.calls).toContain('start.sh --build --quiet')

    const envPath = join(world.target, 'docker/.env')
    const envContent = readFileSync(envPath, 'utf8')
    expect(envContent).toContain('COMPOSE_FILE=compose.local.yaml')
    expect(envContent).toContain('OPENHAMMY_PORT=18080')
    expect(statSync(envPath).mode & 0o777).toBe(0o600)
  })

  it('uses standalone docker-compose when docker compose plugin is unavailable', () => {
    world.set('no_compose_plugin')
    world.seedInstall()
    world.set('has_release_image')
    const res = world.run(['--update', '--non-interactive', '--dir', world.target])
    expect(res.code).toBe(0)
    expect(res.calls).toContain('docker-compose pull')
  })

  it('exits 4 when chosen port is already in use', () => {
    world.set('busy_port', '8080')
    const res = world.run(['--non-interactive', '--mode', 'local', '--dir', world.target, '--port', '8080'])
    expect(res.code).toBe(4)
    expect(res.err).toContain('already in use')
    expect(existsSync(join(world.target, 'docker/.env'))).toBe(false)
  })

  it('exits 3 in non-interactive Tailscale mode when no key is provided', () => {
    const res = world.run(['--non-interactive', '--mode', 'tailscale', '--dir', world.target])
    expect(res.code).toBe(3)
    expect(res.err).toContain('Tailscale mode needs TS_AUTHKEY')
  })

  it('accepts --ts-authkey-file, keeps key out of stdout/stderr/calls, writes .env 0600, and auto-writes OPENHAMMY_ORIGIN', () => {
    const secret = fakeKey('standin-file')
    const keyFile = join(world.root, 'ts-key.txt')
    writeFileSync(keyFile, `${secret}\n`, { mode: 0o600 })

    const res = world.run(['--non-interactive', '--mode', 'tailscale', '--dir', world.target, '--ts-authkey-file', keyFile])
    expect(res.code).toBe(0)
    expect(res.out).toContain('Detected Tailscale address: https://openhammy.tail1234.ts.net')
    expect(res.out).not.toContain(secret)
    expect(res.err).not.toContain(secret)
    expect(res.calls).not.toContain(secret)

    const envPath = join(world.target, 'docker/.env')
    expect(statSync(envPath).mode & 0o777).toBe(0o600)
    const envContent = readFileSync(envPath, 'utf8')
    expect(envContent).toContain(`TS_AUTHKEY=${secret}`)
    expect(envContent).toContain('OPENHAMMY_ORIGIN=https://openhammy.tail1234.ts.net')
    // Start runs once initially and once to reload after OPENHAMMY_ORIGIN is written.
    expect(res.calls.match(/start\.sh/g)?.length).toBe(2)
  })

  it('reads TS_AUTHKEY hidden via /dev/tty in interactive Tailscale mode without echoing it and restores echo', () => {
    const secret = fakeKey('tty-hidden')
    const py = `
import os, pty, select, subprocess, termios, time
env = os.environ.copy()
env["PATH"] = ${JSON.stringify(`${world.bin}:/usr/bin:/bin`)}
env["FAKE_DIR"] = ${JSON.stringify(world.fake)}
env["HOME"] = ${JSON.stringify(world.root)}
pid, fd = pty.fork()
if pid == 0:
    os.execvpe("/bin/sh", ["/bin/sh", ${JSON.stringify(INSTALL_SH)}, "--mode", "tailscale", "--dir", ${JSON.stringify(world.target)}, "--port", "18082"], env)
out = b""
sent_secret = False
echo_after = None
deadline = time.time() + 10
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
        if (not sent_secret) and b"TS_AUTHKEY (hidden):" in out:
            os.write(fd, ${JSON.stringify(`${secret}\n`)}.encode())
            sent_secret = True
        if sent_secret and echo_after is None and b"Downloading openHammy" in out:
            try:
                attrs = termios.tcgetattr(fd)
                echo_after = bool(attrs[3] & termios.ECHO)
            except OSError:
                pass
_, status = os.waitpid(pid, 0)
print(f"EXIT={os.waitstatus_to_exitcode(status)}")
print(f"ECHO_AFTER={echo_after}")
print(out.decode("utf-8", "replace"))
`
    const run = spawnSync('python3', ['-c', py], { encoding: 'utf8' })
    expect(run.stdout).toContain('EXIT=0')
    expect(run.stdout).toContain('ECHO_AFTER=True')
    expect(run.stdout).not.toContain(secret)
    expect(run.stderr).not.toContain(secret)

    const envPath = join(world.target, 'docker/.env')
    expect(statSync(envPath).mode & 0o777).toBe(0o600)
    const envContent = readFileSync(envPath, 'utf8')
    expect(envContent).toContain(`TS_AUTHKEY=${secret}`)
    expect(envContent).toContain('OPENHAMMY_ORIGIN=https://openhammy.tail1234.ts.net')
  })

  it('refuses to prompt for TS_AUTHKEY and exits 3 when stty -echo fails', () => {
    const noEchoBin = join(world.root, 'no-echo-bin')
    mkdirSync(noEchoBin)
    writeFileSync(join(noEchoBin, 'stty'), '#!/bin/sh\ncase "$*" in *-echo*) exit 1 ;; esac\nexec /bin/stty "$@"\n')
    chmodSync(join(noEchoBin, 'stty'), 0o755)
    const py = `
import os, pty, select, time
env = os.environ.copy()
env["PATH"] = ${JSON.stringify(`${noEchoBin}:${world.bin}:/usr/bin:/bin`)}
env["FAKE_DIR"] = ${JSON.stringify(world.fake)}
env["HOME"] = ${JSON.stringify(world.root)}
pid, fd = pty.fork()
if pid == 0:
    os.execvpe("/bin/sh", ["/bin/sh", ${JSON.stringify(INSTALL_SH)}, "--mode", "tailscale", "--dir", ${JSON.stringify(world.target)}, "--port", "18086"], env)
out = b""
deadline = time.time() + 10
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
_, status = os.waitpid(pid, 0)
print(f"EXIT={os.waitstatus_to_exitcode(status)}")
print(out.decode("utf-8", "replace"))
`
    const run = spawnSync('python3', ['-c', py], { encoding: 'utf8' })
    expect(run.stdout).toContain('EXIT=3')
    expect(run.stdout).toContain('Cannot disable terminal echo')
  })

  it('supports pre-created docker/.env with TS_AUTHKEY before fresh git clone or tarball install', () => {
    const secret = fakeKey('precreated')
    mkdirSync(join(world.target, 'docker'), { recursive: true })
    writeFileSync(join(world.target, 'docker/.env'), `TS_AUTHKEY=${secret}\n`, { mode: 0o600 })

    const res = world.run(['--non-interactive', '--mode', 'tailscale', '--dir', world.target, '--port', '18087'])
    expect(res.code).toBe(0)
    expect(existsSync(join(world.target, 'docker/compose.yaml'))).toBe(true)
    const envContent = readFileSync(join(world.target, 'docker/.env'), 'utf8')
    expect(envContent).toContain(`TS_AUTHKEY=${secret}`)
    expect(envContent).toContain('OPENHAMMY_ORIGIN=https://openhammy.tail1234.ts.net')
    expect(statSync(join(world.target, 'docker/.env')).mode & 0o777).toBe(0o600)
  })

  it('keeps Tailscale mode when reconfiguring an existing Tailscale install with --port or --ts-authkey-file and no --mode', () => {
    const oldSecret = fakeKey('reconfig-old')
    const newSecret = fakeKey('reconfig-new')
    world.seedInstall()
    const envPath = join(world.target, 'docker/.env')
    writeFileSync(envPath, `TS_AUTHKEY=${oldSecret}\nOPENHAMMY_PORT=8080\n`, { mode: 0o600 })

    const portRes = world.run(['--non-interactive', '--dir', world.target, '--port', '18088'])
    expect(portRes.code).toBe(0)
    let envContent = readFileSync(envPath, 'utf8')
    expect(envContent).not.toContain('COMPOSE_FILE=compose.local.yaml')
    expect(envContent).toContain(`TS_AUTHKEY=${oldSecret}`)
    expect(envContent).toContain('OPENHAMMY_PORT=18088')

    const keyFile = join(world.root, 'new-key.txt')
    writeFileSync(keyFile, `${newSecret}\n`, { mode: 0o600 })
    const keyRes = world.run(['--non-interactive', '--dir', world.target, '--ts-authkey-file', keyFile])
    expect(keyRes.code).toBe(0)
    envContent = readFileSync(envPath, 'utf8')
    expect(envContent).not.toContain('COMPOSE_FILE=compose.local.yaml')
    expect(envContent).toContain(`TS_AUTHKEY=${newSecret}`)
    expect(keyRes.out).not.toContain(newSecret)
  })

  it('runs compose down under the previous COMPOSE_FILE when switching between local and tailscale modes', () => {
    world.seedInstall()
    const keyFile = join(world.root, 'switch-key.txt')
    writeFileSync(keyFile, `${fakeKey('mode-switch')}\n`, { mode: 0o600 })

    const toTs = world.run(['--non-interactive', '--mode', 'tailscale', '--dir', world.target, '--ts-authkey-file', keyFile])
    expect(toTs.code).toBe(0)
    expect(toTs.calls).toContain('COMPOSE_FILE=compose.local.yaml compose down')

    const toLocal = world.run(['--non-interactive', '--mode', 'local', '--dir', world.target])
    expect(toLocal.code).toBe(0)
    expect(toLocal.calls).toContain('compose down')
    expect(toLocal.out).toContain('Switching from compose.yaml to compose.local.yaml')

    // Manual install (COMPOSE_FILE unset, TS_AUTHKEY empty) still runs compose down when switching to local.
    const manual = new World()
    manual.seedInstall()
    writeFileSync(join(manual.target, 'docker/.env'), 'TS_AUTHKEY=\nOPENHAMMY_PORT=8080\n', { mode: 0o600 })
    const manualToLocal = manual.run(['--non-interactive', '--mode', 'local', '--dir', manual.target])
    expect(manualToLocal.code).toBe(0)
    expect(manualToLocal.calls).toContain('compose down')
    expect(manualToLocal.out).toContain('Switching from compose.yaml to compose.local.yaml')
  })

  it('asks the mode question when picking interactive menu option 3 on an existing install', () => {
    world.seedInstall()
    const py = `
import os, pty, select, time
env = os.environ.copy()
env["PATH"] = ${JSON.stringify(`${world.bin}:/usr/bin:/bin`)}
env["FAKE_DIR"] = ${JSON.stringify(world.fake)}
env["HOME"] = ${JSON.stringify(world.root)}
pid, fd = pty.fork()
if pid == 0:
    os.execvpe("/bin/sh", ["/bin/sh", ${JSON.stringify(INSTALL_SH)}, "--dir", ${JSON.stringify(world.target)}], env)
out = b""
stage = 0
deadline = time.time() + 10
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
        if stage == 0 and b"Change setup" in out and b"Choice [1]:" in out:
            os.write(fd, b"3\\n")
            stage = 1
        elif stage == 1 and b"How do you want to use openHammy?" in out:
            os.write(fd, b"1\\n")
            stage = 2
        elif stage == 2 and b"Port on this computer" in out:
            os.write(fd, b"18092\\n")
            stage = 3
_, status = os.waitpid(pid, 0)
print(f"EXIT={os.waitstatus_to_exitcode(status)}")
print(out.decode("utf-8", "replace"))
`
    const run = spawnSync('python3', ['-c', py], { encoding: 'utf8' })
    expect(run.stdout).toContain('EXIT=0')
    expect(run.stdout).toContain('How do you want to use openHammy?')
    expect(readFileSync(join(world.target, 'docker/.env'), 'utf8')).toContain('OPENHAMMY_PORT=18092')
  })

  it('defaults to local mode non-interactively when --mode is omitted, and exits 1 when docker is stopped', () => {
    const res = world.run(['--non-interactive', '--dir', world.target, '--port', '18089'])
    expect(res.code).toBe(0)
    expect(readFileSync(join(world.target, 'docker/.env'), 'utf8')).toContain('COMPOSE_FILE=compose.local.yaml')

    const stopped = new World()
    stopped.set('docker_stopped')
    const stopRes = stopped.run(['--non-interactive', '--dir', stopped.target])
    expect(stopRes.code).toBe(1)
    expect(stopRes.err).toContain('not running')
  })

  it('does not write OPENHAMMY_UID=0 when run as root on Linux', () => {
    world.set('uname', 'Linux\n')
    world.set('uid', '0\n')
    world.set('gid', '0\n')
    const res = world.run(['--non-interactive', '--mode', 'local', '--dir', world.target, '--port', '18090'])
    expect(res.code).toBe(0)
    const envContent = readFileSync(join(world.target, 'docker/.env'), 'utf8')
    expect(envContent).not.toContain('OPENHAMMY_UID=0')
    expect(envContent).not.toContain('OPENHAMMY_GID=0')
  })

  it('updates repo files before running docker compose pull in release mode', () => {
    world.seedInstall()
    world.set('has_release_image')
    const res = world.run(['--update', '--non-interactive', '--dir', world.target])
    expect(res.code).toBe(0)
    const gitIdx = res.calls.indexOf('git-pulled')
    const pullIdx = res.calls.indexOf('docker compose pull')
    expect(gitIdx).toBeGreaterThanOrEqual(0)
    expect(pullIdx).toBeGreaterThan(gitIdx)
  })

  it('handles interactive /dev/tty prompts for folder, mode, port, and blank TS_AUTHKEY fallback to local', () => {
    const py = `
import os, pty, select, time
env = os.environ.copy()
env["PATH"] = ${JSON.stringify(`${world.bin}:/usr/bin:/bin`)}
env["FAKE_DIR"] = ${JSON.stringify(world.fake)}
env["HOME"] = ${JSON.stringify(world.root)}
pid, fd = pty.fork()
if pid == 0:
    os.execvpe("/bin/sh", ["/bin/sh", ${JSON.stringify(INSTALL_SH)}], env)
out = b""
stage = 0
deadline = time.time() + 10
while time.time() < deadline:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        out += chunk
        if stage == 0 and b"Folder [Enter for default]" in out:
            os.write(fd, ${JSON.stringify(`${world.target}\n`)}.encode())
            stage = 1
        elif stage == 1 and b"Choice [1]:" in out:
            os.write(fd, b"2\\n")
            stage = 2
        elif stage == 2 and b"Port on this computer [8080]:" in out:
            os.write(fd, b"18091\\n")
            stage = 3
        elif stage == 3 and b"TS_AUTHKEY (hidden):" in out:
            os.write(fd, b"\\n")
            stage = 4
_, status = os.waitpid(pid, 0)
print(f"EXIT={os.waitstatus_to_exitcode(status)}")
print(out.decode("utf-8", "replace"))
`
    const run = spawnSync('python3', ['-c', py], { encoding: 'utf8' })
    expect(run.stdout).toContain('EXIT=0')
    expect(run.stdout).toContain('switching to local mode')
    const envContent = readFileSync(join(world.target, 'docker/.env'), 'utf8')
    expect(envContent).toContain('COMPOSE_FILE=compose.local.yaml')
    expect(envContent).toContain('OPENHAMMY_PORT=18091')
  })

  it('falls back to tarball download when git is missing and preserves .env/data/certs on tarball update', () => {
    world.makeTarball({ name: 'version.txt', content: 'v1\n' })
    const noGitBin = join(world.root, 'no-git-bin')
    mkdirSync(noGitBin)
    for (const name of ['docker', 'docker-compose', 'lsof', 'uname', 'id', 'curl']) {
      copyFileSync(join(world.bin, name), join(noGitBin, name))
      chmodSync(join(noGitBin, name), 0o755)
    }
    // Expose standard shell utilities (including gzip for GNU tar -xzf and tail for FAKE_START) without /usr/bin/git.
    for (const tool of ['awk', 'cat', 'chmod', 'cp', 'dirname', 'find', 'grep', 'gunzip', 'gzip', 'head', 'mkdir', 'mktemp', 'mv', 'rm', 'sed', 'sh', 'tail', 'tar', 'tr']) {
      const candidate = [`/usr/bin/${tool}`, `/bin/${tool}`].find((p) => existsSync(p))
      if (candidate) {
        const dest = join(noGitBin, tool)
        if (!existsSync(dest)) {
          writeFileSync(dest, `#!/bin/sh\nexec ${candidate} "$@"\n`)
          chmodSync(dest, 0o755)
        }
      }
    }

    const res = world.run(['--non-interactive', '--mode', 'local', '--dir', world.target, '--port', '18083'], {
      PATH: noGitBin,
    })
    expect(res.code).toBe(0)
    expect(res.out).toContain('git         not found')
    expect(existsSync(join(world.target, 'docker/compose.yaml'))).toBe(true)

    // Seed sentinel data/certs/.env and run tarball --update.
    const envPath = join(world.target, 'docker/.env')
    writeFileSync(envPath, 'COMPOSE_FILE=compose.local.yaml\nOPENHAMMY_PORT=18083\nCUSTOM_KEEP=yes\n', { mode: 0o600 })
    mkdirSync(join(world.target, 'docker/certs'), { recursive: true })
    writeFileSync(join(world.target, 'docker/certs/openhammy.crt'), 'keep-cert')
    writeFileSync(join(world.target, 'docker/openhammy-data/openhammy.sqlite'), 'keep-db')
    world.makeTarball({ name: 'version.txt', content: 'v2\n' })

    const upd = world.run(['--update', '--non-interactive', '--dir', world.target], {
      PATH: noGitBin,
    })
    expect(upd.code).toBe(0)
    expect(readFileSync(envPath, 'utf8')).toContain('CUSTOM_KEEP=yes')
    expect(readFileSync(join(world.target, 'docker/certs/openhammy.crt'), 'utf8')).toBe('keep-cert')
    expect(readFileSync(join(world.target, 'docker/openhammy-data/openhammy.sqlite'), 'utf8')).toBe('keep-db')
    expect(readFileSync(join(world.target, 'version.txt'), 'utf8')).toBe('v2\n')
  })

  it('preserves .env and openhammy-data on second run', () => {
    world.seedInstall()
    const envPath = join(world.target, 'docker/.env')
    writeFileSync(envPath, 'COMPOSE_FILE=compose.local.yaml\nOPENHAMMY_PORT=8080\nKEEP_ME=true\n', { mode: 0o600 })

    const res = world.run(['--non-interactive', '--dir', world.target])
    expect(res.code).toBe(0)
    expect(readFileSync(envPath, 'utf8')).toContain('KEEP_ME=true')
    expect(readFileSync(join(world.target, 'docker/openhammy-data/openhammy.sqlite'), 'utf8')).toBe('sentinel-db')
  })

  it('skips docker compose pull on --update in build mode and runs pull in release mode', () => {
    world.seedInstall()
    const buildUpd = world.run(['--update', '--non-interactive', '--dir', world.target])
    expect(buildUpd.code).toBe(0)
    expect(buildUpd.out).toContain('skipping docker compose pull')
    expect(buildUpd.calls).not.toContain('compose pull')
    expect(buildUpd.calls).toContain('git-pulled')
    expect(buildUpd.calls).toContain('start.sh --build --quiet')

    const w2 = new World()
    w2.seedInstall()
    w2.set('has_release_image')
    const relUpd = w2.run(['--update', '--non-interactive', '--dir', w2.target])
    expect(relUpd.code).toBe(0)
    expect(relUpd.calls).toContain('docker compose pull')
    expect(relUpd.calls).toContain('git-pulled')
    expect(relUpd.calls).toContain('start.sh --quiet')
    expect(relUpd.calls).not.toContain('--build')
  })

  it('auto-writes OPENHAMMY_UID and OPENHAMMY_GID on Linux local mode when not 1000', () => {
    world.set('uname', 'Linux\n')
    world.set('uid', '1001\n')
    world.set('gid', '1002\n')
    const res = world.run(['--non-interactive', '--mode', 'local', '--dir', world.target, '--port', '18084'])
    expect(res.code).toBe(0)
    const envContent = readFileSync(join(world.target, 'docker/.env'), 'utf8')
    expect(envContent).toContain('OPENHAMMY_UID=1001')
    expect(envContent).toContain('OPENHAMMY_GID=1002')
  })

  it('prints TLS instructions and exits 0 for --mode tls without calling start.sh', () => {
    const res = world.run(['--non-interactive', '--mode', 'tls', '--dir', world.target])
    expect(res.code).toBe(0)
    expect(res.out).toContain('docs/https.md')
    expect(res.out).toContain('compose.tls.yaml')
    expect(res.calls).not.toContain('start.sh')
  })
})
