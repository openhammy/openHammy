import { expect } from 'vitest'
import { MODERN_VERSION } from '../src/mcp/route'
import { type SignedIn, signedInHarness, workoutDocument } from './helpers'

// What the tests of /mcp share: a household with two riders, a token, and a client that speaks to /mcp as an AI app does.

export const GRANTED = '2026-10-01T08:00:00.000000Z'

export function details(overrides: Record<string, unknown> = {}) {
  return {
    base_revision: 0,
    unit: 'metric',
    age: 34,
    goals: ['raise_ftp', 'climb_better'],
    weights: [],
    onboarding_step: null,
    onboarded_at: GRANTED,
    heart_rate_consent: true,
    heart_rate_consent_at: GRANTED,
    heart_rate_erased_through: null,
    ...overrides,
  }
}

export function rideBody(overrides: Record<string, unknown> = {}) {
  return {
    started_at: '2026-11-07T09:00:00.000000Z',
    ftp_watts: 250,
    workout_id: 'endurance-60',
    workout_name: 'Endurance 60',
    source: 'trainer',
    planned_seconds: 3600,
    tolerance: 0.05,
    ending: 'completed',
    duration_seconds: 3600,
    summary: {
      duration: 3600,
      averagePower: 180.4,
      normalizedPower: 190.2,
      intensityFactor: 0.761,
      trainingStressScore: 58.4,
      workKilojoules: 650,
      averageCadence: 88,
      averageHeartRate: 141.6,
      maximumHeartRate: 168,
    },
    step_results: {
      tolerance: 0.05,
      controlledResistance: true,
      steps: [{ index: 0, status: 'completed', startSeconds: 0, endSeconds: 3600, targetStartWatts: 180, targetEndWatts: 180, averagePower: 180.4, normalizedPower: 190.2, timeInBand: 0.93 }],
      spans: [],
    },
    events: [],
    sample_count: 0,
    schema_version: 1,
    calc_version: 1,
    ...overrides,
  }
}

export const RIDE_ONE = '00000000-0000-4000-8000-000000000001'
export const RIDE_TWO = '00000000-0000-4000-8000-000000000002'
export const BEN_RIDE = '00000000-0000-4000-8000-000000000003'

export async function setup() {
  const h = await signedInHarness()
  const anna = await h.rider('Anna')
  const ben = await h.rider('Ben')
  const ok = async (reply: Promise<{ status: number; body: unknown }>) => {
    const done = await reply
    expect([200, 201], JSON.stringify(done.body)).toContain(done.status)
  }
  await ok(h.as('PUT', `/api/profiles/${anna}/details`, details()))
  await ok(h.as('PUT', `/api/profiles/${ben}/details`, details({ heart_rate_consent: false, goals: [] })))
  await ok(h.as('POST', `/api/profiles/${anna}/ftp-entries`, { id: 'f1', entry_date: '2026-06-01T00:00:00.000000Z', watts: 240 }))
  await ok(h.as('POST', `/api/profiles/${anna}/ftp-entries`, { id: 'f2', entry_date: '2026-10-01T00:00:00.000000Z', watts: 250 }))
  await ok(h.as('PUT', `/api/profiles/${anna}/rides/${RIDE_ONE}`, rideBody()))
  await ok(h.as('PUT', `/api/profiles/${anna}/rides/${RIDE_TWO}`, rideBody({ started_at: '2026-10-20T09:00:00.000000Z', workout_name: 'Older ride' })))
  await ok(h.as('PUT', `/api/profiles/${ben}/rides/${BEN_RIDE}`, rideBody({ workout_name: 'Ben’s ride' })))
  await ok(h.as('PUT', `/api/profiles/${anna}/workouts/own-1`, { base_revision: 0, name: 'Anna’s intervals', focus: 'Custom', detail: 'My own', document: workoutDocument(1200) }))
  await ok(
    h.as('PUT', `/api/profiles/${anna}/plan-entries/p1`, {
      base_revision: 0,
      day: '2026-11-09',
      workout_source: 'mine',
      workout_id: 'own-1',
      name: 'Anna’s intervals',
      focus: 'Custom',
      detail: '',
      document: workoutDocument(1200),
      ride_id: null,
      deleted: false,
    }),
  )
  await ok(
    h.as('PUT', `/api/profiles/${anna}/plan-entries/p2`, {
      base_revision: 0,
      day: '2026-11-07',
      workout_source: 'mine',
      workout_id: 'own-1',
      name: 'Ridden',
      focus: 'Custom',
      detail: '',
      document: workoutDocument(1200),
      ride_id: RIDE_ONE,
      deleted: false,
    }),
  )
  return { h, anna, ben }
}

export type Setup = Awaited<ReturnType<typeof setup>>

export async function makeToken(h: SignedIn, body: Record<string, unknown> = { name: 'Claude Code' }) {
  const made = await h.as('POST', '/api/access-tokens', body)
  expect(made.status).toBe(201)
  return { secret: made.body.secret as string, id: made.body.token.id as string }
}

let counter = 0

/** One message to /mcp the way an AI app sends it: no cookie, no Origin, a bearer token. `modern` adds the current revision's headers and _meta. */
export function client(h: SignedIn, secret: string | null, options: { modern?: boolean } = {}) {
  const send = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    counter += 1
    const modern = options.modern ?? true
    const body = {
      jsonrpc: '2.0',
      id: counter,
      method,
      params: modern ? { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN_VERSION, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } : params,
    }
    return h.call('POST', '/mcp', {
      bare: true,
      body,
      headers: {
        ...(secret === null ? {} : { authorization: `Bearer ${secret}` }),
        ...(modern ? { 'mcp-protocol-version': MODERN_VERSION, 'mcp-method': method, ...(method === 'tools/call' || method === 'prompts/get' ? { 'mcp-name': String(params['name']) } : {}) } : {}),
        ...headers,
      },
    })
  }
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await send('tools/call', { name, arguments: args })
    expect(reply.status).toBe(200)
    return reply.body.result as { content: { type: string; text: string }[]; structuredContent?: any; isError: boolean }
  }
  return { send, tool }
}

/** What `prompts/get` answers with, or its error. */
export async function prompt(ai: ReturnType<typeof client>, name: string, args: Record<string, unknown> = {}) {
  const reply = await ai.send('prompts/get', { name, arguments: args })
  return reply.body as { result?: { description: string; messages: { role: string; content: { type: string; text: string } }[] }; error?: { code: number; message: string } }
}
