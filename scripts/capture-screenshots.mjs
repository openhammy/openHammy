// Captures the screenshots of the README and the docs from the app itself: the live demo (apps/web/src/demo),
// which is the real screens on sample data, so nothing here is a mock-up and no server or account is needed.
//
//   npm run docs:screenshots                 builds the demo, serves it, and writes docs/assets/screens/
//   npm run docs:screenshots -- --no-build   reuses apps/web/dist-demo as it is
//   npm run docs:screenshots -- --url http://127.0.0.1:4174/   uses a demo that is already being served
//   npm run docs:screenshots -- --out some/folder
//   npm run docs:screenshots -- --only phone-ride,wide-plan   just these (<device>-<name>); the overview pictures are then left alone
//
// It needs Google Chrome (or Chromium: set SCREENSHOT_BROWSER_CHANNEL=chromium, or point
// SCREENSHOT_BROWSER_PATH at an executable). The clock of the page is fixed to one Monday morning and the
// locale and time zone are fixed too, so the dates and figures in the pictures are the same on every run (the
// pixels are not always: small things such as a glow on the tab bar differ, so expect every file to show as changed).
//
// Every screen is taken twice, in light and in dark, on a phone (393 x 852) and on a computer (1440 x 900).
// The demo's own marker ("Demo, sample data") is hidden in these pictures; the README says what they show.
// Afterwards the overview pictures at the top of the README are composed from the screenshots.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The moment every picture is taken at: a Monday morning, so the Plan's week starts today. */
export const FIXED_TIME = '2026-11-16T08:00:00Z'

export const phone = {
  name: 'phone',
  options: { viewport: { width: 393, height: 852 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true },
}
export const wide = { name: 'wide', options: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } }
export const schemes = ['light', 'dark']

/**
 * The screens, by device. `path` is where the demo opens; `prepare` gets the page from there to the screen.
 * The file names are `<device>-<name>-<scheme>.jpg`, and README.md and docs/*.md point at them.
 */
export const shots = {
  phone: [
    { name: 'today', path: '/' },
    { name: 'plan', path: '/plan' },
    { name: 'library', path: '/library' },
    { name: 'workout', path: '/library/workout/ss' },
    { name: 'history', path: '/history' },
    { name: 'ride-detail', path: '/history', prepare: openFirstRide },
    { name: 'profile', path: '/profile' },
    { name: 'preflight', path: '/', prepare: openPreflight },
    { name: 'ride', path: '/', prepare: startRide },
    { name: 'completion', path: '/', prepare: finishRide },
  ],
  wide: [
    { name: 'today', path: '/' },
    { name: 'plan', path: '/plan' },
    { name: 'library', path: '/library' },
    { name: 'workout', path: '/library/workout/ss' },
    { name: 'history', path: '/history', prepare: openFirstRide },
    { name: 'training-load', path: '/history/training-load' },
    { name: 'profile', path: '/profile' },
    { name: 'ride', path: '/', prepare: startRide },
  ],
}

const settle = (page, ms = 700) => page.waitForTimeout(ms)

async function openFirstRide(page) {
  await page.getByTestId('history-ride-row').first().click()
  await settle(page, 1000)
}

async function openPreflight(page) {
  await page.getByRole('button', { name: 'Ride', exact: true }).first().click()
  const preflight = page.getByRole('dialog', { name: 'Ready to ride?' })
  await preflight.getByRole('button', { name: 'Pair trainer' }).click()
  await settle(page)
  await preflight.getByRole('button', { name: 'Pair heart rate strap' }).click()
  await settle(page)
}

/** How far into the ride the ride screen and Completion are taken: the warm-up is 10 minutes, the first interval comes after it. */
const rideSeconds = 14 * 60

async function startRide(page) {
  await openPreflight(page)
  await page.getByRole('dialog', { name: 'Ready to ride?' }).getByRole('button', { name: 'Start workout' }).click()
  // The demo's trainer follows the workout's targets. Let the page's clock run ahead through the warm-up and into the first
  // interval, so the heart rate line and the power chart have a ride to show (the clock is the page's own, see newDemoContext).
  await settle(page, 1500)
  await page.clock.runFor(rideSeconds * 1000)
  await settle(page, 1000)
}

async function finishRide(page) {
  await startRide(page)
  await page.getByRole('button', { name: 'End', exact: true }).click()
  await page.getByRole('dialog', { name: 'End the ride?' }).getByRole('button', { name: 'End and save' }).click()
  await settle(page, 1500)
}

function parseArguments(argv) {
  const options = { build: true, url: null, out: join(root, 'docs/assets/screens'), only: null }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--no-build') options.build = false
    else if (argument === '--url') {
      options.url = argv[(index += 1)]
      options.build = false
    } else if (argument === '--only') options.only = argv[(index += 1)].split(',')
    else if (argument === '--out') options.out = resolve(argv[(index += 1)])
    else throw new Error(`Unknown argument: ${argument}`)
  }
  if (options.url === null || options.url === undefined) options.url = null
  return options
}

/** Starts `vite preview` on the built demo and resolves with its address and a function that stops it. */
async function serveDemo() {
  const port = 4175
  const web = join(root, 'apps/web')
  const vite = join(dirname(createRequire(join(web, 'package.json')).resolve('vite/package.json')), 'bin/vite.js')
  const child = spawn(process.execPath, [vite, 'preview', '--mode', 'demo', '--outDir', 'dist-demo', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: web,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const origin = `http://127.0.0.1:${port}/`
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error('The demo server did not start (is port 4175 in use?)')
    try {
      if ((await fetch(origin)).ok) return { origin, stop: () => child.kill() }
    } catch {
      // Not up yet.
    }
    await new Promise((done) => setTimeout(done, 200))
  }
  child.kill()
  throw new Error('The demo server did not answer')
}

/** A page of the demo, with the clock, locale and time zone fixed, and the demo's own marker hidden. */
async function newDemoContext(browser, device, scheme) {
  const context = await browser.newContext({
    ...device.options,
    colorScheme: scheme,
    // Less motion: the slides and sheets are left out, so each picture is the screen at rest.
    reducedMotion: 'reduce',
    locale: 'en-GB',
    timezoneId: 'UTC',
    // The page's Content-Security-Policy forbids inline styles; this tool needs one to hide the marker.
    bypassCSP: true,
  })
  await context.clock.install({ time: new Date(FIXED_TIME) })
  await context.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent = '.demo-bar{display:none!important}'
      document.head.append(style)
    })
  })
  return context
}

async function capture(browser, origin, out, only) {
  const written = []
  for (const device of [phone, wide]) {
    for (const scheme of schemes) {
      for (const shot of shots[device.name]) {
        if (only !== null && !only.includes(`${device.name}-${shot.name}`)) continue
        const context = await newDemoContext(browser, device, scheme)
        const page = await context.newPage()
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.goto(new URL(shot.path.replace(/^\//u, ''), origin).href)
        await page.getByRole('heading', { level: 1 }).first().waitFor()
        await settle(page)
        if (shot.prepare !== undefined) await shot.prepare(page)
        const file = join(out, `${device.name}-${shot.name}-${scheme}.jpg`)
        await page.screenshot({ path: file, type: 'jpeg', quality: 80 })
        if (errors.length > 0) throw new Error(`${file}: the page failed: ${errors.join('; ')}`)
        written.push(file)
        await context.close()
      }
    }
  }
  return written
}

const dataUri = (file) => `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`

/**
 * The picture at the top of the README: the Plan on a computer with two phones in front of it (Today and the ride
 * screen), on a plain background in the colours of the scheme.
 */
async function composeOverview(browser, out, scheme) {
  const dark = scheme === 'dark'
  const wideShot = dataUri(join(out, `wide-plan-${scheme}.jpg`))
  const left = dataUri(join(out, `phone-today-${scheme}.jpg`))
  const right = dataUri(join(out, `phone-ride-${scheme}.jpg`))
  const html = `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0}
    body{width:1600px;height:900px;position:relative;overflow:hidden;background:${dark ? 'linear-gradient(160deg,#10141c,#171d29)' : 'linear-gradient(160deg,#eaf0fb,#f6f8fc)'}}
    img{position:absolute;display:block;border-radius:18px;box-shadow:0 24px 60px rgba(${dark ? '0,0,0,.6' : '20,40,90,.28'}),0 0 0 1px rgba(${dark ? '255,255,255,.10' : '0,0,0,.08'})}
    .wide{left:48px;top:78px;width:1100px}
    .phone{width:300px;border-radius:34px}
    .a{left:1050px;top:60px}
    .b{left:1270px;top:150px}
  </style>
  <img class="wide" src="${wideShot}"><img class="phone a" src="${left}"><img class="phone b" src="${right}">`
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await page.setContent(html)
  await page.waitForFunction(() => [...document.images].every((image) => image.complete))
  const file = join(out, `overview-${scheme}.jpg`)
  await page.screenshot({ path: file, type: 'jpeg', quality: 82 })
  await context.close()
  return file
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  mkdirSync(options.out, { recursive: true })
  if (options.build) execFileSync('npm', ['run', 'build:demo'], { cwd: root, stdio: 'inherit' })
  const { chromium } = await import('playwright-core')
  const served = options.url === null ? await serveDemo() : { origin: options.url, stop: () => {} }
  const browser = await chromium.launch({
    channel: process.env.SCREENSHOT_BROWSER_PATH === undefined ? (process.env.SCREENSHOT_BROWSER_CHANNEL ?? 'chrome') : undefined,
    executablePath: process.env.SCREENSHOT_BROWSER_PATH,
  })
  try {
    const written = await capture(browser, served.origin, options.out, options.only)
    if (options.only === null) for (const scheme of schemes) written.push(await composeOverview(browser, options.out, scheme))
    console.log(`Wrote ${written.length} pictures to ${options.out}`)
  } finally {
    await browser.close()
    served.stop()
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
