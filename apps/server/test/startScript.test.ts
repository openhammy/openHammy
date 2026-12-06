import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'

// docker/start.sh against a stand-in for the `docker` command. The stand-in answers what the script asks
// (the compose commands, the Tailscale container's status) from files in a folder the test fills, and
// writes down every call, so these tests run without Docker and without a Tailscale account.

const SCRIPT = fileURLToPath(new URL('../../../docker/start.sh', import.meta.url))

/** The stand-in `docker`. What it answers comes from FAKE_DIR; see `World`. */
const FAKE_DOCKER = `#!/bin/sh
echo "COMPOSE_FILE=\${COMPOSE_FILE-} $*" >> "$FAKE_DIR/calls"
case $1 in
  info) [ -e "$FAKE_DIR/docker_stopped" ] && exit 1; exit 0 ;;
  buildx) [ -e "$FAKE_DIR/no_buildx" ] && exit 1; exit 0 ;;
  inspect) cat "$FAKE_DIR/tailscale_state" 2>/dev/null || echo running; exit 0 ;;
  compose) shift ;;
esac
while [ "$1" = -f ]; do shift 2; done
case $1 in
  version) exit 0 ;;
  up)
    if [ -e "$FAKE_DIR/up_fails" ]; then echo "Bind for 127.0.0.1:8080 failed: port is already allocated" >&2; exit 1; fi
    # The app, once it runs, opens its database in the data folder (as seen from here, unless the folder is not shared).
    if [ ! -e "$FAKE_DIR/data_unseen" ]; then
      dir=$(cat "$FAKE_DIR/data_dir" 2>/dev/null || echo openhammy-data)
      mkdir -p "$dir"; : > "$dir/openhammy.sqlite"
    fi
    echo " Container openhammy-openhammy-1  Started"
    exit 0 ;;
  ps)
    if [ "$2" = -q ]; then echo "id-$3"; else echo "NAME  STATUS"; fi
    exit 0 ;;
  port)
    # The Tailscale container publishes the port in the default setup; the app itself does in compose.local.yaml.
    if [ "$2" = tailscale ] && [ ! -e "$FAKE_DIR/no_tailscale_service" ]; then echo "127.0.0.1:8080"; exit 0; fi
    if [ "$2" = openhammy ] && [ -e "$FAKE_DIR/local_shape" ]; then echo "127.0.0.1:8080"; exit 0; fi
    exit 1 ;;
  config)
    # compose.local.yaml has the app alone; compose.tls.yaml has the helper that hands over the data folder too.
    if [ -e "$FAKE_DIR/local_shape" ]; then echo openhammy
    elif [ -e "$FAKE_DIR/no_tailscale_service" ]; then printf 'data-owner\\nopenhammy\\n'
    else printf 'data-owner\\ntailscale\\nopenhammy\\n'; fi
    exit 0 ;;
  logs)
    for last; do :; done
    cat "$FAKE_DIR/log_$last" 2>/dev/null
    exit 0 ;;
  exec)
    shift
    [ "$1" = -T ] && shift
    service=$1
    shift
    case "$service $*" in
      "openhammy node "*) [ -e "$FAKE_DIR/app_down" ] && exit 1; exit 0 ;;
      "openhammy printenv OPENHAMMY_ORIGIN") cat "$FAKE_DIR/origin" 2>/dev/null; exit 0 ;;
      "openhammy openhammy qr "*) [ -e "$FAKE_DIR/no_qr" ] && exit 1; echo "[QR of $3]"; exit 0 ;;
      "tailscale sh -c "*TS_AUTHKEY*) cat "$FAKE_DIR/key" 2>/dev/null || echo key; exit 0 ;;
      "tailscale sh -c "*serve.json*)
        if [ -e "$FAKE_DIR/tailscale_state" ] && [ "$(cat "$FAKE_DIR/tailscale_state")" != running ]; then exit 1; fi
        if [ -e "$FAKE_DIR/serve_json_folder" ]; then echo folder; else echo file; fi; exit 0 ;;
      "tailscale tailscale --socket=/tmp/tailscaled.sock status --json") [ -e "$FAKE_DIR/status.json" ] || exit 1; cat "$FAKE_DIR/status.json"; exit 0 ;;
    esac
    exit 1 ;;
esac
exit 1
`

/** The stand-ins for uname, id and chown: Darwin, the test's own user, and a chown that only writes itself down. */
const FAKE_UNAME = `#!/bin/sh
cat "$FAKE_DIR/uname" 2>/dev/null || echo Darwin
`
const FAKE_ID = `#!/bin/sh
cat "$FAKE_DIR/uid" 2>/dev/null || /usr/bin/id "$@"
`
const FAKE_CHOWN = `#!/bin/sh
echo "chown $*" >> "$FAKE_DIR/calls"
`

/** The stand-in for curl: the app's health answer at the published address, unless another program holds the port. */
const FAKE_CURL = `#!/bin/sh
[ -e "$FAKE_DIR/port_taken" ] && { echo '<h1>Directory listing</h1>'; exit 0; }
echo '{"ok":true}'
`

/** The stand-in for the tailscale command of the computer itself. */
const FAKE_HOST_TAILSCALE = `#!/bin/sh
case $1 in
  status) cat "$FAKE_DIR/host_status.json" ;;
  serve) cat "$FAKE_DIR/host_serve" 2>/dev/null ;;
esac
`

/** What `tailscale status --json` prints: indented by two spaces, with the machine's own entry before the others. */
function status(fields: { state?: string; name?: string; certDomains?: string[] | null } = {}): string {
  const { state = 'Running', name = 'openhammy.tail1234.ts.net.', certDomains = ['openhammy.tail1234.ts.net'] } = fields
  return JSON.stringify(
    {
      Version: '1.80.0',
      BackendState: state,
      AuthURL: '',
      Self: { ID: 'n1', HostName: 'openhammy', DNSName: name, Online: true },
      Health: [],
      MagicDNSSuffix: 'tail1234.ts.net',
      CertDomains: certDomains,
      Peer: { 'nodekey:aa': { ID: 'n2', HostName: 'phone', DNSName: 'phone.tail1234.ts.net.' } },
    },
    null,
    2,
  )
}

interface Outcome {
  readonly code: number | null
  readonly out: string
  readonly err: string
  readonly calls: string
}

class World {
  readonly root = mkdtempSync(join(tmpdir(), 'openhammy-start-'))
  readonly fake = join(this.root, 'fake')
  readonly folder = join(this.root, 'docker')
  readonly bin = join(this.root, 'bin')

  constructor() {
    for (const folder of [this.fake, this.folder, this.bin]) mkdirSync(folder)
    for (const [name, content] of [['docker', FAKE_DOCKER], ['uname', FAKE_UNAME], ['id', FAKE_ID], ['chown', FAKE_CHOWN], ['curl', FAKE_CURL]] as const) {
      writeFileSync(join(this.bin, name), content)
      chmodSync(join(this.bin, name), 0o755)
    }
    copyFileSync(SCRIPT, join(this.folder, 'start.sh'))
    writeFileSync(join(this.folder, 'compose.yaml'), 'name: openhammy\n')
    writeFileSync(join(this.folder, 'serve.json'), '{}\n')
    this.set('status.json', status())
  }

  /** Sets what the stand-in answers: a file in its folder. */
  set(name: string, content = ''): this {
    writeFileSync(join(this.fake, name), content)
    return this
  }

  /** Gives the computer its own Tailscale, signed in as `name`, serving openHammy or not. */
  withHostTailscale(name: string, serving: boolean, file = 'host-tailscale'): string {
    const command = join(this.bin, file)
    writeFileSync(command, FAKE_HOST_TAILSCALE)
    chmodSync(command, 0o755)
    this.set('host_status.json', status({ name }))
    if (serving) this.set('host_serve', `https://${name.replace(/\.$/u, '')} (tailnet only)\n|-- / proxy http://127.0.0.1:8080\n`)
    return command
  }

  run(args: string[] = [], env: Record<string, string> = {}, script = join(this.folder, 'start.sh')): Outcome {
    const result = spawnSync('/bin/sh', [script, ...args], {
      cwd: this.folder,
      encoding: 'utf8',
      env: { PATH: `${this.bin}:/usr/bin:/bin`, FAKE_DIR: this.fake, OPENHAMMY_START_WAIT: '2', OPENHAMMY_START_POLL: '1', OPENHAMMY_HOST_TAILSCALE: '', ...env },
    })
    const calls = existsSync(join(this.fake, 'calls')) ? readFileSync(join(this.fake, 'calls'), 'utf8') : ''
    return { code: result.status, out: result.stdout, err: result.stderr, calls }
  }
}

let world: World
beforeEach(() => {
  world = new World()
})

describe('docker/start.sh', () => {
  it('starts the containers, then prints the address Tailscale reports, and a QR code of it', () => {
    world.set('origin', 'https://openhammy.tail1234.ts.net')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.calls).toContain('compose up -d')
    expect(result.out).toContain('openHammy is running at https://openhammy.tail1234.ts.net\n')
    expect(result.out).toContain('[QR of https://openhammy.tail1234.ts.net]')
    // The machine's own name, not a peer's, and without the dot at the end of a DNS name.
    expect(result.out).not.toContain('phone.tail1234')
    expect(result.out).not.toContain('ts.net.')
    // The origin is already set in .env, so there is nothing more to say.
    expect(result.out).not.toContain('OPENHAMMY_ORIGIN')
    expect(result.err).toBe('')
  })

  it('asks for OPENHAMMY_ORIGIN to be set when the container has none, or another address', () => {
    expect(world.run().out).toContain('OPENHAMMY_ORIGIN=https://openhammy.tail1234.ts.net')
    world.set('origin', 'https://old.example.ts.net')
    expect(world.run().out).toContain('OPENHAMMY_ORIGIN=https://openhammy.tail1234.ts.net')
  })

  it('builds the image with --build, by adding the build file to the compose files', () => {
    const result = world.run(['--build'])
    expect(result.calls).toContain('COMPOSE_FILE=compose.yaml:compose.build.yaml compose up -d --build')
    expect(new World().run().calls).not.toContain('compose.build.yaml')
  })

  it('explains the missing buildx plugin and the fix before a --build, and does not try to build', () => {
    world.set('no_buildx')
    const result = world.run(['--build'])
    expect(result.code).toBe(1)
    expect(result.err).toContain('"buildx" plugin')
    expect(result.err).toContain('brew install docker-buildx')
    expect(result.err).toContain('"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]')
    expect(result.err).toContain('probably has this line already')
    expect(result.err).toContain('Only if the line is missing')
    expect(result.err).toContain('docker-buildx-plugin')
    expect(result.calls).toContain('buildx version')
    expect(result.calls).not.toContain('compose up')
  })

  it('needs no buildx to start from the release image', () => {
    world.set('no_buildx')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.calls).not.toContain('buildx')
    expect(result.calls).toContain('compose up -d')
  })

  it('builds from source with --build: adds compose.build.yaml and asks compose to build', () => {
    const result = world.run(['--build'])
    expect(result.code).toBe(0)
    expect(result.calls).toContain('COMPOSE_FILE=compose.yaml:compose.build.yaml compose up -d --build')
  })

  it('still prints the address when this version of openHammy cannot draw the QR code', () => {
    world.set('no_qr')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).toContain('openHammy is running at https://openhammy.tail1234.ts.net')
    expect(result.out).toContain('No QR code')
  })

  it('warns when the tailnet has no HTTPS certificates yet', () => {
    world.set('status.json', status({ certDomains: null }))
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).toContain('Enable HTTPS')
  })

  it('answers with this computer\'s address and no QR when there is no Tailscale key', () => {
    world.set('key', 'nokey')
    world.set('status.json')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).toContain('openHammy is running at http://127.0.0.1:8080')
    expect(result.out).toContain('TS_AUTHKEY')
    expect(result.out).not.toContain('[QR')
  })

  it('stops instead of printing an address that reaches another program (Colima reports no port clash)', () => {
    world.set('key', 'nokey')
    world.set('port_taken')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.out).not.toContain('openHammy is running at')
    expect(result.err).toContain('http://127.0.0.1:8080 does not reach it')
    expect(result.err).toContain('OPENHAMMY_PORT=8081')
  })

  it('explains a serve.json that is a folder even when openHammy answers and there is no Tailscale key', () => {
    world.set('key', 'nokey')
    world.set('serve_json_folder')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('made an empty folder where serve.json should be')
    expect(result.err).toContain('not saving openHammy\'s data to your disk')
  })

  it('trusts a running Tailscale container whose serve.json is a file over an old error in its log', () => {
    world.set('key', 'nokey')
    world.set('log_tailscale', 'ERROR: /config/serve.json is a folder, not a file.\n')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).toContain('openHammy is running at http://127.0.0.1:8080\n')
    expect(result.err).not.toContain('serve.json')
  })

  it('reads OPENHAMMY_ORIGIN as a list, matching any entry regardless of capitals', () => {
    world.set('origin', 'https://other.example, HTTPS://OpenHammy.tail1234.ts.net/')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).not.toContain('OPENHAMMY_ORIGIN')
  })

  describe('when Tailscale already runs on this computer', () => {
    it('says nothing about it to someone who set no key and did not ask', () => {
      world.set('key', 'nokey')
      const host = world.withHostTailscale('studio.tail1234.ts.net.', false)
      const result = world.run([], { OPENHAMMY_HOST_TAILSCALE: host })
      expect(result.code).toBe(0)
      expect(result.out).toContain('openHammy is running at http://127.0.0.1:8080')
      expect(result.out).not.toContain('serve --bg')
      expect(result.out).not.toContain('studio.tail1234')
    })

    it('with --tailscale, shows the command that makes it serve openHammy and the address it will have', () => {
      world.set('key', 'nokey')
      const host = world.withHostTailscale('studio.tail1234.ts.net.', false)
      const result = world.run(['--tailscale'], { OPENHAMMY_HOST_TAILSCALE: host })
      expect(result.code).toBe(0)
      expect(result.out).toContain(`${host} serve --bg 8080`)
      expect(result.out).toContain('https://studio.tail1234.ts.net')
      expect(result.out).not.toContain('openHammy is running at https://')
    })

    it('writes the command as the bare word when it is on the PATH, and the whole path of the Mac app otherwise', () => {
      world.set('key', 'nokey')
      world.withHostTailscale('studio.tail1234.ts.net.', false, 'tailscale')
      expect(world.run(['--tailscale'], { OPENHAMMY_HOST_TAILSCALE: 'tailscale' }).out).toContain('\n  tailscale serve --bg 8080\n')
      const mac = world.withHostTailscale('studio.tail1234.ts.net.', false, 'Tailscale App')
      const result = world.run(['--tailscale'], { OPENHAMMY_HOST_TAILSCALE: mac })
      expect(result.out).toContain(`  '${mac}' serve --bg 8080\n`)
      expect(result.out).toContain('keeps its command inside the app')
    })

    it('offers the way without being asked when a key was set and Tailscale did not come up', () => {
      world.set('status.json', status({ state: 'NeedsLogin' }))
      const host = world.withHostTailscale('studio.tail1234.ts.net.', false)
      const result = world.run([], { OPENHAMMY_HOST_TAILSCALE: host })
      expect(result.code).toBe(1)
      expect(result.out).toContain(`${host} serve --bg 8080`)
    })

    it('shows the address and a QR code once it serves openHammy', () => {
      world.set('key', 'nokey')
      const host = world.withHostTailscale('studio.tail1234.ts.net.', true)
      const result = world.run([], { OPENHAMMY_HOST_TAILSCALE: host })
      expect(result.code).toBe(0)
      expect(result.out).toContain('openHammy is running at https://studio.tail1234.ts.net\n')
      expect(result.out).toContain('[QR of https://studio.tail1234.ts.net]')
    })
  })

  it('says Tailscale is not signed in, and how to fix it, when it needs a login', () => {
    world.set('status.json', status({ state: 'NeedsLogin' }))
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('Tailscale is not signed in')
    expect(result.err).toContain('step 3c')
    expect(result.out).toContain('openHammy is running at http://127.0.0.1:8080 (on this computer only)')
    expect(result.out).not.toContain('https://openhammy')
  })

  it('says a machine waits for approval', () => {
    world.set('status.json', status({ state: 'NeedsMachineAuth' }))
    expect(world.run().err).toContain('approve')
  })

  it('names the Tailscale container when it keeps restarting, with the end of its log', () => {
    rmFake('status.json')
    world.set('tailscale_state', 'restarting\n')
    world.set('log_tailscale', 'backend error: invalid key: API key does not exist\n')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('The Tailscale container is "restarting"')
    expect(result.err).toContain('invalid key: API key does not exist')
  })

  it('explains a serve.json that is a folder (Docker cannot see this folder), with the Colima command', () => {
    world.set('serve_json_folder')
    world.set('app_down')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('made an empty folder where serve.json should be')
    expect(result.err).toContain('colima start --mount $HOME:w --mount')
    expect(result.err).toContain('docker compose down')
  })

  it('finds the same fault in the Tailscale log when the container is not running to ask', () => {
    world.set('app_down')
    world.set('tailscale_state', 'restarting\n')
    world.set('log_tailscale', 'ERROR: /config/serve.json is a folder, not a file.\n')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('made an empty folder where serve.json should be')
  })

  it('explains an openHammy that never answers, with the containers and its log', () => {
    world.set('app_down')
    world.set('log_openhammy', 'EACCES: permission denied, open /data/openhammy.sqlite\n')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('openHammy did not answer within 2 seconds')
    expect(result.err).toContain('NAME  STATUS')
    expect(result.err).toContain('permission denied')
  })

  it('blames the Tailscale container when openHammy never answers and that is not running', () => {
    world.set('app_down')
    world.set('tailscale_state', 'exited\n')
    expect(world.run().err).toContain('The Tailscale container is "exited"')
  })

  it('reports a failed docker compose up and stops', () => {
    world.set('up_fails')
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('could not start openHammy')
    expect(result.out).not.toContain('openHammy is running')
  })

  it('names --build for a start that fails for want of a release image, and OPENHAMMY_PORT for a busy port', () => {
    world.set('up_fails')
    const result = world.run()
    expect(result.err).toContain('"denied"')
    expect(result.err).toContain('./start.sh --build')
    expect(result.err).toContain('OPENHAMMY_PORT=8081')
    expect(result.err).toContain('OPENHAMMY_TLS_PORT')
    expect(result.err).toContain('"Port 8080 is already in use" in docs/install.md')
  })

  it('does not send a failed --build to --build again', () => {
    world.set('up_fails')
    const result = world.run(['--build'])
    expect(result.code).toBe(1)
    expect(result.err).toContain('OPENHAMMY_PORT=8081')
    expect(result.err).not.toContain('"denied"')
    expect(result.err).not.toContain('  ./start.sh --build')
  })

  it('keeps the compose files from COMPOSE_FILE when it builds, and adds the build file once', () => {
    const tls = world.run(['--build'], { COMPOSE_FILE: 'compose.tls.yaml' })
    expect(tls.calls).toContain('COMPOSE_FILE=compose.tls.yaml:compose.build.yaml compose up -d --build')
    expect(tls.calls).not.toContain('COMPOSE_FILE=compose.yaml:compose.build.yaml')
    const again = new World().run(['--build'], { COMPOSE_FILE: 'compose.tls.yaml:compose.build.yaml' })
    expect(again.calls).toContain('COMPOSE_FILE=compose.tls.yaml:compose.build.yaml compose up -d --build')
  })

  it('reads COMPOSE_FILE from .env when it builds, as Docker Compose does, and the environment wins over it', () => {
    writeFileSync(join(world.folder, '.env'), '# comment\nTS_AUTHKEY=\nCOMPOSE_FILE="compose.tls.yaml"\n')
    expect(world.run(['--build']).calls).toContain('COMPOSE_FILE=compose.tls.yaml:compose.build.yaml compose up -d --build')
    const other = new World()
    writeFileSync(join(other.folder, '.env'), 'COMPOSE_FILE=compose.tls.yaml\r\n')
    expect(other.run(['--build'], { COMPOSE_FILE: 'compose.yaml' }).calls).toContain('COMPOSE_FILE=compose.yaml:compose.build.yaml compose up -d --build')
  })

  it('has no Tailscale address to look up in the setup with a certificate of its own, but shows OPENHAMMY_ORIGIN', () => {
    world.set('no_tailscale_service')
    world.set('origin', 'https://openhammy.home.example/')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).toContain('openHammy is running at https://openhammy.home.example\n')
    expect(result.out).toContain('[QR of https://openhammy.home.example]')
  })

  it('shows and draws only the first address when OPENHAMMY_ORIGIN lists several', () => {
    world.set('no_tailscale_service')
    world.set('origin', ' https://openhammy.home.example/ ,https://other.example')
    const result = world.run()
    expect(result.code).toBe(0)
    expect(result.out).toContain('openHammy is running at https://openhammy.home.example\n')
    expect(result.out).toContain('[QR of https://openhammy.home.example]\n')
    expect(result.out).not.toContain('other.example')
  })

  describe('on this computer only, without the Tailscale container (compose.local.yaml)', () => {
    beforeEach(() => {
      world.set('no_tailscale_service')
      world.set('local_shape')
    })

    it('prints this computer\'s address, draws no QR code, and makes the data folder first', () => {
      const result = world.run()
      expect(result.code).toBe(0)
      expect(result.out).toContain('openHammy is running at http://127.0.0.1:8080\n')
      expect(result.out).not.toContain('[QR')
      expect(result.out).not.toContain('TS_AUTHKEY')
      expect(result.calls).toContain('compose up -d')
      expect(existsSync(join(world.folder, 'openhammy-data'))).toBe(true)
    })

    it('makes the data folder OPENHAMMY_DATA names, in .env or the environment', () => {
      writeFileSync(join(world.folder, '.env'), 'OPENHAMMY_DATA=./from-env-file\n')
      world.set('data_dir', './from-env-file')
      expect(world.run().code).toBe(0)
      expect(existsSync(join(world.folder, 'from-env-file'))).toBe(true)
      const other = new World()
      other.set('no_tailscale_service')
      other.set('local_shape')
      other.set('data_dir', join(other.root, 'elsewhere'))
      expect(other.run([], { OPENHAMMY_DATA: join(other.root, 'elsewhere') }).code).toBe(0)
      expect(existsSync(join(other.root, 'elsewhere'))).toBe(true)
    })

    it('on Linux, starts when the data folder belongs to the user the app runs as (OPENHAMMY_UID, from .env or the environment)', () => {
      world.set('uname', 'Linux\n')
      const own = String(process.getuid?.())
      writeFileSync(join(world.folder, '.env'), `OPENHAMMY_UID=${own}\n`)
      const result = world.run()
      expect(result.code).toBe(0)
      expect(result.out).toContain('openHammy is running at http://127.0.0.1:8080\n')
      expect(result.calls).not.toContain('chown')
      const other = new World()
      other.set('no_tailscale_service')
      other.set('local_shape')
      other.set('uname', 'Linux\n')
      expect(other.run([], { OPENHAMMY_UID: own }).code).toBe(0)
    })

    it('on Linux, stops before starting when the data folder belongs to someone else, and says what to set or chown', () => {
      world.set('uname', 'Linux\n')
      const own = String(process.getuid?.())
      const group = String(process.getgid?.())
      const result = world.run([], { OPENHAMMY_UID: '4242', OPENHAMMY_GID: '4343' })
      expect(result.code).toBe(1)
      expect(result.err).toContain(`openHammy runs as user 4242, but its data folder ./openhammy-data belongs to user ${own}`)
      expect(result.err).toContain(`  OPENHAMMY_UID=${own}\n  OPENHAMMY_GID=${group}\n`)
      expect(result.err).toContain("  sudo chown -R 4242:4343 './openhammy-data'")
      expect(result.calls).not.toContain('compose up')
      expect(result.calls).not.toContain('chown')
    })

    it('on Linux, run as root, hands a data folder it has just made to the app\'s user, but never one that was there', () => {
      world.set('uname', 'Linux\n')
      world.set('uid', '0\n')
      const made = world.run()
      expect(made.code).toBe(0)
      expect(made.calls).toContain('chown -- 1000:1000 ./openhammy-data')
      expect(made.calls).toContain('compose up -d')
      const there = new World()
      there.set('no_tailscale_service')
      there.set('local_shape')
      there.set('uname', 'Linux\n')
      there.set('uid', '0\n')
      mkdirSync(join(there.folder, 'openhammy-data'))
      const result = there.run()
      expect(result.code).toBe(1)
      expect(result.err).toContain('openHammy runs as user 1000, but its data folder ./openhammy-data belongs to user')
      expect(result.calls).not.toContain('chown')
      expect(result.calls).not.toContain('compose up')
    })

    it('does not look at the owner on a Mac, or in the setups whose helper hands the folder over', () => {
      expect(world.run([], { OPENHAMMY_UID: '4242' }).code).toBe(0)
      const tls = new World()
      tls.set('no_tailscale_service')
      tls.set('uname', 'Linux\n')
      tls.set('origin', 'https://openhammy.home.example')
      expect(tls.run([], { OPENHAMMY_UID: '4242' }).code).toBe(0)
    })

    it('keeps the setup with --build, and adds the build file', () => {
      const result = world.run(['--build'], { COMPOSE_FILE: 'compose.local.yaml' })
      expect(result.calls).toContain('COMPOSE_FILE=compose.local.yaml:compose.build.yaml compose up -d --build')
    })

    it('says the data is going into Docker\'s machine when the folder on this computer gets no database', () => {
      world.set('data_unseen')
      const result = world.run()
      expect(result.code).toBe(1)
      expect(result.err).toContain('is not saving to ./openhammy-data on this computer')
      expect(result.err).toContain('colima start --mount $HOME:w --mount')
      expect(result.out).not.toContain('openHammy is running')
    })

    it('mentions Tailscale on this computer only when it already serves openHammy, or when asked', () => {
      const idle = world.withHostTailscale('studio.tail1234.ts.net.', false)
      expect(world.run([], { OPENHAMMY_HOST_TAILSCALE: idle }).out).not.toContain('studio.tail1234')
      expect(world.run(['--tailscale'], { OPENHAMMY_HOST_TAILSCALE: idle }).out).toContain(`${idle} serve --bg 8080`)
      const serving = world.withHostTailscale('studio.tail1234.ts.net.', true)
      expect(world.run([], { OPENHAMMY_HOST_TAILSCALE: serving }).out).toContain('openHammy is running at https://studio.tail1234.ts.net\n')
    })
  })

  describe('with --quiet', () => {
    it('prints only the address when Tailscale is set up, and nothing from Docker', () => {
      world.set('origin', 'https://openhammy.tail1234.ts.net')
      const result = world.run(['--quiet'])
      expect(result.code).toBe(0)
      expect(result.out).toBe('openHammy is running at https://openhammy.tail1234.ts.net\n')
      expect(result.err).toBe('')
    })

    it('prints only the address with no Tailscale key, and works as -q', () => {
      world.set('key', 'nokey')
      const result = world.run(['-q'])
      expect(result.code).toBe(0)
      expect(result.out).toBe('openHammy is running at http://127.0.0.1:8080\n')
    })

    it('still says what needs doing: the address to put in .env', () => {
      const result = world.run(['--quiet'])
      expect(result.out).toContain('openHammy is running at https://openhammy.tail1234.ts.net\n')
      expect(result.out).toContain('OPENHAMMY_ORIGIN=https://openhammy.tail1234.ts.net')
      expect(result.out).not.toContain('[QR')
      expect(result.out).not.toContain('Scan the code')
    })

    it('shows what Docker said when the start fails, and the usual reasons', () => {
      world.set('up_fails')
      const result = world.run(['--quiet'])
      expect(result.code).toBe(1)
      expect(result.err).toContain('Bind for 127.0.0.1:8080 failed')
      expect(result.err).toContain('could not start openHammy')
    })

    it('keeps the progress lines in the normal output', () => {
      world.set('key', 'nokey')
      const result = world.run()
      expect(result.out).toContain('Starting openHammy')
      expect(result.out).toContain('Container openhammy-openhammy-1  Started')
    })
  })

  it('stops before starting anything when serve.json is an empty folder left by an earlier try', () => {
    const folder = join(world.folder, 'serve.json')
    spawnSync('rm', [folder])
    mkdirSync(folder)
    const result = world.run()
    expect(result.code).toBe(1)
    expect(result.err).toContain('serve.json in this folder is an empty folder')
    expect(result.calls).not.toContain('compose up')
  })

  it('stops when Docker is not installed or not running', () => {
    const bare = join(world.root, 'bare')
    mkdirSync(bare)
    symlinkSync('/usr/bin/dirname', join(bare, 'dirname'))
    const missing = world.run([], { PATH: bare })
    expect(missing.code).toBe(1)
    expect(missing.err).toContain('Docker is not installed')

    world.set('docker_stopped')
    const stopped = world.run()
    expect(stopped.code).toBe(1)
    expect(stopped.err).toContain('not running')
    expect(stopped.calls).not.toContain('compose up')
  })

  it('knows --help and refuses an option it does not know', () => {
    const help = world.run(['--help'])
    expect(help.code).toBe(0)
    expect(help.out).toContain('Usage: ./start.sh [--build] [--quiet] [--tailscale]')
    expect(help.calls).toBe('')
    const unknown = world.run(['--frobnicate'])
    expect(unknown.code).toBe(2)
    expect(unknown.err).toContain('Unknown option: --frobnicate')
  })

  describe('when the folder is a git clone', () => {
    const git = (cwd: string, ...args: string[]): string => {
      const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
      if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`)
      return result.stdout.trim()
    }

    /** The world's folder is made part of a clone (root/docker inside the repository at root) of a bare repository next to it. */
    function makeClone(): { origin: string; other: string } {
      const origin = join(world.root, 'origin.git')
      git(world.root, 'init', '--quiet', '--bare', '-b', 'main', origin)
      git(world.root, 'init', '--quiet', '-b', 'main')
      writeFileSync(join(world.root, '.gitignore'), 'fake/\nbin/\n')
      git(world.root, 'add', '.')
      git(world.root, 'commit', '--quiet', '-m', 'first')
      git(world.root, 'remote', 'add', 'origin', origin)
      git(world.root, 'push', '--quiet', '-u', 'origin', 'main')
      const other = join(world.root, 'other')
      git(world.root, 'clone', '--quiet', origin, other)
      return { origin, other }
    }
    const pushNewCommit = (other: string): void => {
      writeFileSync(join(other, 'news.txt'), 'a newer version\n')
      git(other, 'add', '.')
      git(other, 'commit', '--quiet', '-m', 'second')
      git(other, 'push', '--quiet', 'origin', 'main')
    }

    it('prints the exact git pull command when the clone is behind, changes nothing, and still starts', () => {
      const { other } = makeClone()
      pushNewCommit(other)
      const before = git(world.root, 'rev-parse', 'HEAD')
      const result = world.run()
      expect(result.code).toBe(0)
      expect(result.err).toContain('1 commit(s) behind origin/main')
      expect(result.err).toContain(`git -C '${realpathSync(world.root)}' pull`)
      expect(result.calls).toContain('compose up -d')
      expect(git(world.root, 'rev-parse', 'HEAD')).toBe(before)
    })

    it('says nothing when the clone is up to date', () => {
      makeClone()
      const result = world.run()
      expect(result.code).toBe(0)
      expect(result.err).toBe('')
    })

    it('says nothing when the remote cannot be reached', () => {
      const { origin, other } = makeClone()
      pushNewCommit(other)
      git(world.root, 'remote', 'set-url', 'origin', `${origin}-gone`)
      const result = world.run()
      expect(result.code).toBe(0)
      expect(result.err).toBe('')
      expect(result.calls).toContain('compose up -d')
    })

    it('says nothing when the branch has no upstream', () => {
      const { other } = makeClone()
      pushNewCommit(other)
      git(world.root, 'branch', '--unset-upstream')
      expect(world.run().err).toBe('')
    })

    it('never lets ssh ask for a passphrase or host key, and says nothing when it cannot connect', () => {
      const { other } = makeClone()
      pushNewCommit(other)
      git(world.root, 'remote', 'set-url', 'origin', 'ssh://git@example.invalid/repo.git')
      const ssh = join(world.bin, 'ssh')
      writeFileSync(ssh, `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_DIR/ssh_args"\nexit 255\n`)
      chmodSync(ssh, 0o755)
      const result = world.run()
      expect(result.code).toBe(0)
      expect(result.err).toBe('')
      expect(result.calls).toContain('compose up -d')
      const args = readFileSync(join(world.fake, 'ssh_args'), 'utf8').split('\n')
      expect(args).toContain('BatchMode=yes')
    })

    it('uses the ssh command the owner set instead of its own', () => {
      const { other } = makeClone()
      pushNewCommit(other)
      git(world.root, 'remote', 'set-url', 'origin', 'ssh://git@example.invalid/repo.git')
      const mine = join(world.bin, 'my-ssh')
      writeFileSync(mine, `#!/bin/sh\nprintf '%s\\n' "$@" > "$FAKE_DIR/my_ssh_args"\nexit 255\n`)
      chmodSync(mine, 0o755)
      const result = world.run([], { GIT_SSH_COMMAND: mine })
      expect(result.code).toBe(0)
      expect(result.err).toBe('')
      expect(readFileSync(join(world.fake, 'my_ssh_args'), 'utf8').split('\n')).not.toContain('BatchMode=yes')
    })

    it('does not wait longer than the fetch timeout for a remote that never answers', () => {
      const { other } = makeClone()
      pushNewCommit(other)
      // A remote command that sleeps: the fetch cannot finish, so the script has to give up on it.
      git(world.root, 'config', 'core.sshCommand', 'sleep 30 #')
      git(world.root, 'remote', 'set-url', 'origin', 'ssh://example.invalid/repo.git')
      const started = Date.now()
      const result = world.run([], { OPENHAMMY_START_FETCH_TIMEOUT: '1' })
      expect(result.code).toBe(0)
      expect(result.err).toBe('')
      expect(Date.now() - started).toBeLessThan(15_000)
    })
  })

  it('says nothing about git when the folder is not a clone', () => {
    const result = world.run()
    expect(result.err).toBe('')
    expect(result.code).toBe(0)
  })

  // A Mac's disk ignores capitals in a path, so the same folder can be reached as /volumes/mydisk/...
  // On a disk that tells them apart (Linux) there is no wrong spelling to reach it by.
  const caseInsensitive = ((): boolean => {
    const probe = mkdtempSync(join(tmpdir(), 'openhammy-case-'))
    writeFileSync(join(probe, 'a'), '')
    return existsSync(join(probe, 'A'))
  })()
  it.skipIf(!caseInsensitive)('stops when the folder is spelled with other capitals than the disk has, and gives the exact cd command', () => {
    const wrong = world.folder.replace('/docker', '/DOCKER').replace(/\/openhammy-start-/u, '/OpenHammy-Start-')
    expect(wrong).not.toBe(world.folder)
    const result = world.run([], {}, join(wrong, 'start.sh'))
    expect(result.code).toBe(1)
    expect(result.err).toContain(`cd '${world.folder}' && ./start.sh`)
    expect(result.calls).not.toContain('compose up')
  })
})

function rmFake(name: string): void {
  spawnSync('rm', ['-f', join(world.fake, name)])
}
