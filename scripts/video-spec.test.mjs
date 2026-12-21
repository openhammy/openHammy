// Intent: launch-film generator specification matches openHammy's design tokens, curated 3x12 Sweet Spot
// workout structure, dark screenshot assets and 34.5 s / 24 fps / 828-frame edit invariants, and refuses
// scratch paths inside the git worktree.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadPythonSpec() {
  const out = execFileSync(
    'python3',
    [
      '-c',
      [
        'import json, sys',
        'sys.path.insert(0, "video")',
        'import spec',
        'print(json.dumps({',
        '  "FPS": spec.FPS,',
        '  "WIDTH": spec.WIDTH,',
        '  "HEIGHT": spec.HEIGHT,',
        '  "TOTAL_FRAMES": spec.TOTAL_FRAMES,',
        '  "DURATION_S": spec.DURATION_S,',
        '  "AUDIO_RATE": spec.AUDIO_RATE,',
        '  "MUSIC_STOP_FRAME": spec.MUSIC_STOP_FRAME,',
        '  "MUSIC_STOP_SAMPLE": spec.MUSIC_STOP_SAMPLE,',
        '  "BRAND_BLUE": list(spec.BRAND_BLUE),',
        '  "ZONES": {k: list(v) for k, v in spec.ZONES.items()},',
        '  "AVATAR_INITIALS": list(spec.AVATAR_INITIALS),',
        '  "ROLL_CALL_ITEMS": [[n, list(c)] for n, c in spec.ROLL_CALL_ITEMS],',
        '  "SWEET_SPOT_BLOCKS": list(spec.SWEET_SPOT_BLOCKS),',
        '  "PLANNED_HARD_CUTS": list(spec.PLANNED_HARD_CUTS),',
        '  "PLANNED_DIP_CENTRES": list(spec.PLANNED_DIP_CENTRES),',
        '  "DIP_BLACK_RANGES": [list(r) for r in spec.DIP_BLACK_RANGES],',
        '  "PAUSE_STILL_RANGE": list(spec.PAUSE_STILL_RANGE),',
        '  "TAIL_STILL_RANGE": list(spec.TAIL_STILL_RANGE),',
        '  "TAIL_BLACK_START": spec.TAIL_BLACK_START,',
        '  "DARK_SCREENS_24": list(spec.DARK_SCREENS_24),',
        '}))',
      ].join('\n'),
    ],
    { cwd: root, encoding: 'utf8' },
  )
  return JSON.parse(out)
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

function parseRootTokensCss() {
  const css = readFileSync(join(root, 'apps/web/src/styles/tokens.css'), 'utf8')
  const beforeDark = css.split('@media (prefers-color-scheme: dark)')[0]
  const pick = (varName) => {
    const match = beforeDark.match(new RegExp(`${varName}:\\s*(#[0-9a-fA-F]{6})\\s*;`, 'u'))
    assert.ok(match, `missing ${varName} in tokens.css`)
    return hexToRgb(match[1])
  }
  return {
    brand: pick('--brand'),
    zones: {
      Z1: pick('--z1'),
      Z2: pick('--z2'),
      Z3: pick('--z3'),
      Z4: pick('--z4'),
      Z5: pick('--z5'),
      Z6: pick('--z6'),
      Z7: pick('--z7'),
    },
  }
}

function unrollCatalogSweetSpot() {
  const catalog = JSON.parse(readFileSync(join(root, 'packages/catalog/catalog.json'), 'utf8'))
  const collection = catalog.collections.find((c) => c.id === 'ftp-builder-8')
  assert.ok(collection, 'ftp-builder-8 collection must exist')
  const entry = collection.weeks[0].workouts.find((w) => w.id === 'ftp-builder-8.w1.a')
  assert.ok(entry, '3x12 Sweet Spot workout must exist')

  const flat = []
  for (const step of entry.workout.structure.steps) {
    if (step.type === 'ramp') {
      flat.push({ low: step.from, high: step.to })
    } else if (step.type === 'repeat') {
      for (let i = 0; i < step.times; i++) {
        for (const inner of step.steps) flat.push({ low: inner.target, high: inner.target })
      }
    } else if (step.type === 'steady') {
      flat.push({ low: step.target, high: step.target })
    }
  }
  return flat
}

test('launch film spec matches openHammy tokens, catalog workout and recipe timing rules', () => {
  const spec = loadPythonSpec()
  const tokens = parseRootTokensCss()

  assert.equal(spec.FPS, 24)
  assert.equal(spec.WIDTH, 1920)
  assert.equal(spec.HEIGHT, 1080)
  assert.equal(spec.TOTAL_FRAMES, 828)
  assert.equal(spec.DURATION_S, 34.5)
  assert.equal(spec.MUSIC_STOP_FRAME, 696)
  assert.equal(spec.MUSIC_STOP_SAMPLE, 29 * spec.AUDIO_RATE)
  assert.ok((spec.TOTAL_FRAMES - spec.MUSIC_STOP_FRAME) / spec.FPS >= 4.5)

  assert.deepEqual(spec.BRAND_BLUE, tokens.brand)
  assert.deepEqual(spec.ZONES, tokens.zones)

  const expectedBlocks = unrollCatalogSweetSpot()
  assert.deepEqual(
    spec.SWEET_SPOT_BLOCKS.map(({ low, high }) => ({ low, high })),
    expectedBlocks,
  )

  assert.deepEqual(spec.PLANNED_HARD_CUTS, [174, 191, 205, 241, 289, 405, 428, 534, 636])
  assert.deepEqual(spec.PLANNED_DIP_CENTRES, [462, 487])
  for (let i = 0; i < spec.PLANNED_DIP_CENTRES.length; i++) {
    const [a, b] = spec.DIP_BLACK_RANGES[i]
    assert.equal(b - a + 1, 3)
    assert.equal(Math.floor((a + b) / 2), spec.PLANNED_DIP_CENTRES[i])
  }

  assert.ok(spec.PAUSE_STILL_RANGE[1] - spec.PAUSE_STILL_RANGE[0] + 1 >= 24)
  assert.deepEqual(spec.TAIL_STILL_RANGE, [696, 708])
  assert.equal(spec.TAIL_BLACK_START, 709)

  const darkFilesOnDisk = readdirSync(join(root, 'docs/assets/screens'))
    .filter((name) => name.endsWith('-dark.jpg'))
    .sort()
  assert.equal(darkFilesOnDisk.length, 19)
  assert.equal(spec.DARK_SCREENS_24.length, 24)
  assert.deepEqual([...new Set(spec.DARK_SCREENS_24)].sort(), darkFilesOnDisk)
  assert.ok(existsSync(join(root, 'apps/web/brand/openhammy-logo.png')))
  assert.equal(spec.AVATAR_INITIALS.length, 8)
  assert.equal(spec.ROLL_CALL_ITEMS.length, 9)
})

test('validate_work_dir refuses a scratch work directory inside the git worktree', () => {
  const insideWork = join(root, 'video', 'tmp-inside-worktree')
  const res = spawnSync(
    'python3',
    [
      '-c',
      'import pathlib, sys; sys.path.insert(0, "video"); import spec; spec.validate_work_dir(pathlib.Path(sys.argv[1]))',
      insideWork,
    ],
    { cwd: root, encoding: 'utf8' },
  )
  assert.notEqual(res.status, 0)
  assert.match(res.stderr, /Keep --work-dir outside the git worktree/u)
  assert.equal(existsSync(insideWork), false)
})
