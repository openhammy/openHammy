// Reads a FIT workout file into workout steps. A port of the Swift FITWorkoutImport: a deliberately
// small FIT reader for this file kind only. It checks the header and both CRCs, follows definition and
// data messages (including compressed-timestamp headers and developer fields, which it skips) and keeps
// only `file_id`, `workout` and `workout_step`. Every other message is skipped by its declared size. It
// never reads past the data the header declares, and it refuses files over `maximumBytes`.
//
// What it maps, and what it changes or refuses, is described at `ImportedWorkout.notes` and
// `FitImportError`: heart-rate targets, open durations and open targets are converted and listed;
// distance, calorie and conditional durations are refused; watts become a share of the given FTP (an
// error when there is none).

import { type Cadence, type Step, clampedDuration, cogganUpperPercents, named, targetRange, zoneCount } from '@openhammy/domain'
import { fitChecksum } from './fit'

// MARK: Results

/** A workout read from a FIT workout file, ready for the editor: the name the file gave it (if any), its steps, and every change made so the steps fit what can be ridden. */
export interface ImportedWorkout {
  /** `workout.wkt_name`, trimmed; null when the file has none (the caller names it from the file). */
  readonly name: string | null
  readonly steps: readonly Step[]
  /** One entry per kind of change, in a fixed order; empty when the file mapped exactly. */
  readonly notes: readonly FitImportChange[]
}

/** The kinds of change the importer makes so a step can be ridden. */
export type FitImportChangeKind =
  /** A step that ended on the lap button now has a fixed length. */
  | 'openDurationGivenLength'
  /** A step with no target became a 50% FTP "Free ride" step. */
  | 'openTargetFreeRide'
  /** A heart-rate target was replaced by the step's power target, or by a power taken from its intensity. */
  | 'heartRateTargetReplaced'
  /** A step with only a cadence target got a power taken from its intensity. */
  | 'powerFromIntensity'
  /** A heart-rate target on the second target was dropped. */
  | 'secondaryHeartRateDropped'
  /** Watts were turned into a share of FTP at `ftpWatts`. */
  | 'wattsConverted'
  /** A length or target outside what the editor allows was moved to its nearest limit. */
  | 'adjustedToLimits'

/** Something the importer changed so a step could be ridden. Steps are numbered from 1, in the order the file lists them. */
export type FitImportChange =
  | { readonly kind: Exclude<FitImportChangeKind, 'wattsConverted'>; readonly steps: readonly number[] }
  | { readonly kind: 'wattsConverted'; readonly ftpWatts: number; readonly steps: readonly number[] }

/** The sentence for one change: "3 open steps given fixed lengths (steps 1, 3, 4)". */
export function fitImportChangeText(change: FitImportChange): string {
  const steps = change.steps
  const location = steps.length === 1 ? `step ${steps[0]}` : `steps ${steps.join(', ')}`
  const count = steps.length
  switch (change.kind) {
    case 'openDurationGivenLength':
      return `${count} open ${count === 1 ? 'step' : 'steps'} given fixed lengths (${location})`
    case 'openTargetFreeRide':
      return `${count} ${count === 1 ? 'step' : 'steps'} without a target set to 50% FTP, free ride (${location})`
    case 'heartRateTargetReplaced':
      return `Heart-rate ${count === 1 ? 'target' : 'targets'} replaced by power (${location})`
    case 'powerFromIntensity':
      return `Power added to ${count} cadence-only ${count === 1 ? 'step' : 'steps'} (${location})`
    case 'secondaryHeartRateDropped':
      return `Secondary heart-rate ${count === 1 ? 'target' : 'targets'} dropped (${location})`
    case 'wattsConverted':
      return `Watts converted to % FTP at ${change.ftpWatts} W (${location})`
    case 'adjustedToLimits':
      return `${count} ${count === 1 ? 'step' : 'steps'} moved to the nearest length or target openHammy allows (${location})`
  }
}

/** A condition a step ends on, or a repeat runs until, which can't be ridden. */
export type FitImportCondition = 'distance' | 'calories' | 'heartRate' | 'power' | 'trainingStress' | 'other'

/** A target there is no power for. */
export type FitImportTarget = 'speed' | 'grade' | 'resistance' | 'swimStroke' | 'other'

/** Why one step can't be ridden. */
export type FitUnsupportedReason =
  /** A step that ends on, or a repeat that runs until, a condition. `repeats` tells which. */
  | { readonly kind: 'condition'; readonly condition: FitImportCondition; readonly repeats: boolean }
  /** A target with no power: speed, grade, resistance, swimming. */
  | { readonly kind: 'target'; readonly target: FitImportTarget }
  /** A power zone above Z7. */
  | { readonly kind: 'powerZone'; readonly zone: number }
  /** A power target with no readable value. */
  | { readonly kind: 'powerTarget' }
  /** A step with no length. */
  | { readonly kind: 'zeroLength' }
  /** A repeat that does not point back at an earlier step. */
  | { readonly kind: 'badRepeat' }

/** Why a FIT file was not imported, each with one plain sentence for the rider (`fitImportErrorText`). */
export type FitImportError =
  /** The file is over `FitWorkoutImport.maximumBytes`. */
  | { readonly kind: 'fileTooLarge' }
  /** Not a FIT file: the header, the CRC or the records are wrong. */
  | { readonly kind: 'notAFITFile' }
  /** A FIT file that stops before its own length or its CRC. */
  | { readonly kind: 'truncated' }
  /** An activity: a recorded ride, not a workout. */
  | { readonly kind: 'recordedRide' }
  /** A FIT file of another kind (a course, settings, …). */
  | { readonly kind: 'notAWorkout' }
  /** A workout for another sport; `sport` is a name such as "running". */
  | { readonly kind: 'notCycling'; readonly sport: string }
  /** A workout with no steps. */
  | { readonly kind: 'noSteps' }
  /** Every step ends on the lap button, so there is nothing to give a length to. */
  | { readonly kind: 'allStepsOpen' }
  /** A step that can't be ridden. `number` is the step's 1-based place in the file. */
  | { readonly kind: 'unsupportedStep'; readonly number: number; readonly reason: FitUnsupportedReason }
  /** The workout has watts targets and there is no FTP to turn them into a share of. */
  | { readonly kind: 'ftpRequired' }
  /** More than 10,000 steps once repeats are played out. */
  | { readonly kind: 'tooLong' }
  /** Repeats nested deeper than the editor allows. */
  | { readonly kind: 'nestedTooDeep' }
  /** A repeat count outside 1…50 on step `number`. */
  | { readonly kind: 'repeatCountOutOfRange'; readonly number: number; readonly count: number }

const conditionPhrase: Record<FitImportCondition, string> = {
  distance: 'a distance',
  calories: 'calories',
  heartRate: 'a heart rate',
  power: 'a power',
  trainingStress: 'a training stress score',
  other: 'a condition',
}

const targetPhrase: Record<FitImportTarget, string> = {
  speed: 'a speed',
  grade: 'a grade',
  resistance: 'a resistance',
  swimStroke: 'a swim stroke',
  other: 'a target',
}

/** The one plain sentence a rider reads when a file is not imported. */
export function fitImportErrorText(error: FitImportError): string {
  switch (error.kind) {
    case 'fileTooLarge':
      return 'This file is too big to be a workout. openHammy reads FIT workouts up to 1 MB.'
    case 'notAFITFile':
      return "This isn't a FIT file, or it is damaged."
    case 'truncated':
      return 'This FIT file is incomplete. Export it again from the source app.'
    case 'recordedRide':
      return 'This is a recorded ride, not a workout. openHammy imports structured workouts.'
    case 'notAWorkout':
      return "This FIT file isn't a workout. openHammy imports structured workouts."
    case 'notCycling':
      return `This is a ${error.sport} workout. openHammy imports cycling workouts.`
    case 'noSteps':
      return 'This workout has no steps.'
    case 'allStepsOpen':
      return 'Every step in this workout ends on the lap button. Give a step a time in the source app and export again.'
    case 'unsupportedStep': {
      const { number, reason } = error
      switch (reason.kind) {
        case 'condition': {
          const verb = reason.repeats ? 'repeats until' : 'ends on'
          const fix = reason.repeats ? 'a number of repeats' : 'a time'
          return `Step ${number} ${verb} ${conditionPhrase[reason.condition]}, which openHammy can't ride. Change it to ${fix} in the source app and export again.`
        }
        case 'target':
          return `Step ${number} targets ${targetPhrase[reason.target]}, which openHammy can't ride. Change it to a power target in the source app and export again.`
        case 'powerZone':
          return `Step ${number} targets power zone ${reason.zone}, which openHammy doesn't have. Change it to a zone from 1 to 7 or a power in the source app and export again.`
        case 'powerTarget':
          return `Step ${number} has a power target openHammy can't read. Set it as a power range or a zone in the source app and export again.`
        case 'zeroLength':
          return `Step ${number} has no length. Give it a time in the source app and export again.`
        case 'badRepeat':
          return `The repeat at step ${number} doesn't point back at earlier steps.`
      }
      break
    }
    case 'ftpRequired':
      return 'This workout uses watts. Enter your FTP to turn them into a share of it.'
    case 'tooLong':
      return 'This workout has more than 10,000 steps once its repeats are played out.'
    case 'nestedTooDeep':
      return 'This workout nests repeats deeper than openHammy allows.'
    case 'repeatCountOutOfRange':
      return `Step ${error.number} repeats ${error.count} times. openHammy allows 1 to 50 repeats.`
  }
}

export type FitWorkoutDecoding = { readonly ok: true; readonly workout: ImportedWorkout } | { readonly ok: false; readonly error: FitImportError }

/** Thrown inside the reader, and turned into a `FitWorkoutDecoding` by `decode`. */
class FitImportFailure extends Error {
  readonly error: FitImportError

  constructor(error: FitImportError) {
    super(error.kind)
    this.name = 'FitImportFailure'
    this.error = error
  }
}

function fail(error: FitImportError): never {
  throw new FitImportFailure(error)
}

// MARK: Importer

export const FitWorkoutImport = {
  /** Files bigger than this are refused before anything is read. */
  maximumBytes: 1_048_576,
  /** A step that ends on the lap button gets this length: ten minutes as the first step of the workout (a warm-up), five minutes anywhere else. */
  openWarmupSeconds: 600,
  openStepSeconds: 300,
  /** The share of FTP given to a step without a target, and to a heart-rate or cadence-only step by its intensity. */
  freeRideTarget: 0.5,
  restTarget: 0.5,
  activeTarget: 0.75,
  /** Zone 7 has no upper limit; its step is set to this share of FTP. */
  zoneSevenTarget: 1.6,

  /** Reads `data` at the rider's FTP (null for none). Never throws. */
  decode(data: Uint8Array, ftpWatts: number | null): FitWorkoutDecoding {
    try {
      return { ok: true, workout: read(data, ftpWatts) }
    } catch (error) {
      if (error instanceof FitImportFailure) return { ok: false, error: error.error }
      return { ok: false, error: { kind: 'notAFITFile' } }
    }
  },
} as const

// MARK: Container

interface FieldDefinition {
  readonly number: number
  readonly size: number
  readonly baseType: number
}

interface Definition {
  readonly global: number
  readonly bigEndian: boolean
  readonly fields: readonly FieldDefinition[]
  readonly developerSize: number
}

/** The raw value of a field: an unsigned integer (absent when it holds the base type's "invalid" value) or text. */
type Value = number | string

type Message = Map<number, Value>

interface Messages {
  fileType: number | undefined
  hasFileID: boolean
  workout: Message | undefined
  steps: Message[]
}

const numberOf = (message: Message, field: number): number | undefined => {
  const value = message.get(field)
  return typeof value === 'number' ? value : undefined
}

const textOf = (message: Message, field: number): string | undefined => {
  const value = message.get(field)
  return typeof value === 'string' ? value : undefined
}

function read(data: Uint8Array, ftpWatts: number | null): ImportedWorkout {
  if (data.length > FitWorkoutImport.maximumBytes) fail({ kind: 'fileTooLarge' })
  const bytes = data
  if (bytes.length < 12) return fail({ kind: [12, 14].includes(bytes[0] ?? 0) ? 'truncated' : 'notAFITFile' })
  const headerSize = bytes[0] as number
  const magic = String.fromCharCode(bytes[8] as number, bytes[9] as number, bytes[10] as number, bytes[11] as number)
  if ((headerSize !== 12 && headerSize !== 14) || magic !== '.FIT') fail({ kind: 'notAFITFile' })
  const dataSize = (bytes[4] as number) + (bytes[5] as number) * 2 ** 8 + (bytes[6] as number) * 2 ** 16 + (bytes[7] as number) * 2 ** 24
  if (bytes.length < headerSize + dataSize + 2) fail({ kind: 'truncated' })
  if (headerSize === 14) {
    const stored = (bytes[12] as number) | ((bytes[13] as number) << 8)
    // A zero header CRC means the writer did not compute one.
    if (stored !== 0 && stored !== fitChecksum(bytes.subarray(0, 12))) fail({ kind: 'notAFITFile' })
  }
  const end = headerSize + dataSize
  const stored = (bytes[end] as number) | ((bytes[end + 1] as number) << 8)
  if (stored !== fitChecksum(bytes.subarray(0, end))) fail({ kind: 'notAFITFile' })

  return workoutFrom(messagesIn(bytes, headerSize, end), ftpWatts)
}

/** `file_id`, `workout` and `workout_step` messages of the records in `bytes[start..<end]`. */
function messagesIn(bytes: Uint8Array, start: number, end: number): Messages {
  const definitions = new Map<number, Definition>()
  const found: Messages = { fileType: undefined, hasFileID: false, workout: undefined, steps: [] }
  let offset = start

  const take = (count: number): Uint8Array => {
    if (count < 0 || offset + count > end) fail({ kind: 'notAFITFile' })
    const slice = bytes.subarray(offset, offset + count)
    offset += count
    return slice
  }

  const readData = (local: number): void => {
    const definition = definitions.get(local)
    if (definition === undefined) return fail({ kind: 'notAFITFile' })
    const wanted = [0, 26, 27].includes(definition.global)
    const message: Message = new Map()
    for (const field of definition.fields) {
      const raw = take(field.size)
      if (!wanted) continue
      const value = valueOf(raw, field.baseType, definition.bigEndian)
      if (value !== undefined) message.set(field.number, value)
    }
    take(definition.developerSize)
    switch (definition.global) {
      case 0:
        if (!found.hasFileID) {
          found.hasFileID = true
          const type = message.get(0)
          found.fileType = typeof type === 'number' ? type : undefined
        }
        break
      case 26:
        if (found.workout === undefined) found.workout = message
        break
      case 27:
        found.steps.push(message)
        break
    }
  }

  while (offset < end) {
    const header = take(1)[0] as number
    if ((header & 0x80) !== 0) {
      // Compressed-timestamp header: always a data message; the time is in the header.
      readData((header >> 5) & 0x03)
    } else if ((header & 0x40) !== 0) {
      const fixed = take(5) // reserved, architecture, global number, field count
      const bigEndian = fixed[1] === 1
      const global = bigEndian ? ((fixed[2] as number) << 8) | (fixed[3] as number) : ((fixed[3] as number) << 8) | (fixed[2] as number)
      const fields: FieldDefinition[] = []
      for (let index = 0; index < (fixed[4] as number); index += 1) {
        const raw = take(3)
        fields.push({ number: raw[0] as number, size: raw[1] as number, baseType: raw[2] as number })
      }
      let developerSize = 0
      if ((header & 0x20) !== 0) {
        const count = take(1)[0] as number
        for (let index = 0; index < count; index += 1) developerSize += take(3)[1] as number
      }
      definitions.set(header & 0x0f, { global, bigEndian, fields, developerSize })
    } else {
      readData(header & 0x0f)
    }
  }
  return found
}

/** The first value of a field, or undefined for the base type's invalid value or a size too small. */
function valueOf(raw: Uint8Array, baseType: number, bigEndian: boolean): Value | undefined {
  switch (baseType & 0x1f) {
    case 0x07: {
      // string: NUL-terminated UTF-8
      const nul = raw.indexOf(0)
      const text = new TextDecoder('utf-8').decode(nul < 0 ? raw : raw.subarray(0, nul)).trim()
      return text === '' ? undefined : text
    }
    case 0x00:
    case 0x02:
    case 0x0a:
    case 0x04:
    case 0x0b:
    case 0x06:
    case 0x0c: {
      // unsigned (enum, uint8/16/32 and the z kinds)
      let size: number
      switch (baseType & 0x1f) {
        case 0x00:
        case 0x02:
        case 0x0a:
          size = 1
          break
        case 0x04:
        case 0x0b:
          size = 2
          break
        default:
          size = 4
      }
      if (raw.length < size) return undefined
      let value = 0
      for (let index = 0; index < size; index += 1) value = value * 256 + (raw[bigEndian ? index : size - 1 - index] as number)
      const invalid = [0x0a, 0x0b, 0x0c].includes(baseType & 0x1f) ? 0 : 2 ** (8 * size) - 1
      return value === invalid ? undefined : value
    }
    default:
      return undefined
  }
}

// MARK: Workout

const activityType = 4
const workoutType = 5

function workoutFrom(messages: Messages, ftpWatts: number | null): ImportedWorkout {
  if (messages.fileType !== undefined) {
    if (messages.fileType === activityType) fail({ kind: 'recordedRide' })
    if (messages.fileType !== workoutType) fail({ kind: 'notAWorkout' })
  } else if (messages.steps.length === 0 && messages.workout === undefined) {
    fail({ kind: 'notAWorkout' })
  }
  const sport = messages.workout === undefined ? undefined : numberOf(messages.workout, 4)
  if (sport !== undefined && sport !== 0 && sport !== 2) fail({ kind: 'notCycling', sport: sportName(sport) })
  if (messages.steps.length === 0) fail({ kind: 'noSteps' })

  const builder = new StepBuilder(ftpWatts)
  builder.build(messages.steps)
  const steps = builder.output.map((entry) => entry.step)
  checkLimits(steps)
  return { name: messages.workout === undefined ? null : (textOf(messages.workout, 8) ?? null), steps, notes: builder.notes() }
}

function sportName(sport: number): string {
  switch (sport) {
    case 1:
      return 'running'
    case 5:
      return 'swimming'
    case 10:
      return 'training'
    case 11:
      return 'walking'
    case 15:
      return 'rowing'
    default:
      return 'non-cycling'
  }
}

/** Mirrors the editor's bounds (`isEditable`): nesting depth 8 and 10,000 steps once repeats are played out. Repeat counts are checked where the repeat is built. */
function checkLimits(steps: readonly Step[]): void {
  const count = (list: readonly Step[], depth: number): number => {
    if (depth > 8) return fail({ kind: 'nestedTooDeep' })
    let total = 0
    for (const step of list) {
      if (step.type === 'repeat') {
        const inner = count(step.steps, depth + 1)
        if (inner > Math.floor(10_000 / step.times)) fail({ kind: 'tooLong' })
        total += inner * step.times
      } else {
        total += 1
      }
      if (total > 10_000) fail({ kind: 'tooLong' })
    }
    return total
  }
  count(steps, 0)
}

// MARK: Step mapping

const durationType = { time: 0, open: 5, repeatUntilSteps: 6 } as const

const targetType = {
  speed: 0,
  heartRate: 1,
  open: 2,
  cadence: 3,
  power: 4,
  grade: 5,
  resistance: 6,
  power3s: 7,
  power10s: 8,
  power30s: 9,
  powerLap: 10,
  swimStroke: 11,
  speedLap: 12,
  heartRateLap: 13,
} as const

/** The intensities that mean easy riding (rest, warm-up, cool-down, recovery): a cadence-only or heart-rate step with one of them gets the rest power, any other the active power. */
const easyIntensities: ReadonlySet<number> = new Set([1, 2, 3, 4])

/** The repeat-until durations: a repeat step that runs until a condition. */
const repeatDurations: ReadonlySet<number> = new Set([7, 8, 9, 10, 11, 12, 13, 17, 18, 27])

function conditionOf(duration: number): FitImportCondition {
  switch (duration) {
    case 1:
    case 8:
      return 'distance'
    case 4:
    case 9:
      return 'calories'
    case 2:
    case 3:
    case 10:
    case 11:
      return 'heartRate'
    case 12:
    case 13:
    case 14:
    case 15:
    case 17:
    case 18:
    case 19:
    case 20:
    case 21:
    case 22:
    case 23:
    case 24:
    case 25:
    case 26:
      return 'power'
    case 16:
    case 27:
      return 'trainingStress'
    default:
      return 'other'
  }
}

/** What one target (primary or secondary) asks for. */
interface Resolved {
  power: number | undefined
  cadence: Cadence | undefined
  open: boolean
  heartRate: boolean
}

interface Built {
  readonly step: Step
  /** The position in the file of the first file step it covers (a repeat covers everything it wraps). */
  readonly start: number
  /** The 1-based step number. */
  readonly number: number
}

class StepBuilder {
  /** The steps built so far. */
  output: Built[] = []
  private readonly changes = new Map<FitImportChangeKind, number[]>()
  private ftpUsed: number | undefined

  constructor(private readonly ftpWatts: number | null) {}

  notes(): FitImportChange[] {
    return [...this.changes].map(([kind, steps]) => {
      const sorted = [...new Set(steps)].sort((a, b) => a - b)
      return kind === 'wattsConverted' ? { kind, ftpWatts: this.ftpUsed as number, steps: sorted } : { kind, steps: sorted }
    })
  }

  private note(kind: FitImportChangeKind, step: number): void {
    const steps = this.changes.get(kind)
    if (steps === undefined) this.changes.set(kind, [step])
    else steps.push(step)
  }

  build(messages: readonly Message[]): void {
    // Steps are listed by message_index when the file gives it; repeats point at that index.
    const indexed = messages.map((message, position) => ({ message, index: numberOf(message, 254) ?? position, position }))
    const ordered = [...indexed].sort((a, b) => a.index - b.index || a.position - b.position)
    const positionOfIndex = new Map<number, number>()
    ordered.forEach((entry, position) => {
      if (!positionOfIndex.has(entry.index)) positionOfIndex.set(entry.index, position)
    })
    if (ordered.every((entry) => numberOf(entry.message, 1) === durationType.open)) fail({ kind: 'allStepsOpen' })

    ordered.forEach((entry, position) => {
      const number = position + 1
      if ((numberOf(entry.message, 1) ?? durationType.time) === durationType.repeatUntilSteps) {
        this.wrapRepeat(entry.message, position, number, positionOfIndex)
      } else {
        this.output.push({ step: this.ride(entry.message, position, number), start: position, number })
      }
    })
  }

  private wrapRepeat(message: Message, position: number, number: number, positionOfIndex: ReadonlyMap<number, number>): void {
    const from = numberOf(message, 2)
    const startPosition = from === undefined ? undefined : positionOfIndex.get(from)
    const first = startPosition === undefined ? -1 : this.output.findIndex((entry) => entry.start === startPosition)
    if (startPosition === undefined || startPosition >= position || first < 0) fail({ kind: 'unsupportedStep', number, reason: { kind: 'badRepeat' } })
    const count = numberOf(message, 4) ?? 0
    if (count < 1) fail({ kind: 'unsupportedStep', number, reason: { kind: 'badRepeat' } })
    if (count > 50) fail({ kind: 'repeatCountOutOfRange', number, count })
    const wrapped = this.output.splice(first)
    this.output.push({ step: { type: 'repeat', times: count, steps: wrapped.map((entry) => entry.step) }, start: startPosition as number, number })
  }

  // MARK: One step

  private ride(message: Message, position: number, number: number): Step {
    const duration = numberOf(message, 1) ?? durationType.time
    let seconds: number
    let openDuration = false
    switch (duration) {
      case durationType.time: {
        const milliseconds = numberOf(message, 2)
        if (milliseconds === undefined || !(milliseconds > 0)) return fail({ kind: 'unsupportedStep', number, reason: { kind: 'zeroLength' } })
        seconds = milliseconds / 1000
        break
      }
      case durationType.open:
        seconds = position === 0 ? FitWorkoutImport.openWarmupSeconds : FitWorkoutImport.openStepSeconds
        openDuration = true
        break
      default:
        return fail({ kind: 'unsupportedStep', number, reason: { kind: 'condition', condition: conditionOf(duration), repeats: repeatDurations.has(duration) } })
    }

    const intensity = numberOf(message, 7)
    const primary = this.resolve(numberOf(message, 3), numberOf(message, 4), numberOf(message, 5), numberOf(message, 6), number)
    let power = primary.power
    let cadence = primary.cadence
    if (primary.heartRate) this.note('heartRateTargetReplaced', number)
    const secondaryType = numberOf(message, 19)
    if (secondaryType !== undefined) {
      const secondary = this.resolve(secondaryType, numberOf(message, 20), numberOf(message, 21), numberOf(message, 22), number)
      if (power === undefined) power = secondary.power
      if (cadence === undefined) cadence = secondary.cadence
      if (secondary.heartRate) this.note('secondaryHeartRateDropped', number)
    }

    const open = primary.open && power === undefined
    let name = textOf(message, 0)
    let target: number
    if (power !== undefined) {
      target = power
    } else if (open && cadence === undefined) {
      target = FitWorkoutImport.freeRideTarget
      if (name === undefined) name = 'Free ride'
      this.note('openTargetFreeRide', number)
    } else {
      target = intensityTarget(intensity)
      if (!primary.heartRate) this.note('powerFromIntensity', number)
    }
    if (openDuration) this.note('openDurationGivenLength', number)

    let adjusted = false
    const clampedTarget = Math.min(targetRange.max, Math.max(targetRange.min, target))
    if (clampedTarget !== target) {
      target = clampedTarget
      adjusted = true
    }
    const clamped = clampedDuration(seconds)
    if (clamped !== null && clamped !== seconds) {
      seconds = clamped
      adjusted = true
    }
    if (adjusted) this.note('adjustedToLimits', number)
    return named({ type: 'steady', seconds, target, ...(cadence === undefined ? {} : { cadence }) }, name)
  }

  private resolve(type: number | undefined, value: number | undefined, low: number | undefined, high: number | undefined, number: number): Resolved {
    if (type === undefined) return { power: undefined, cadence: undefined, open: true, heartRate: false }
    const result: Resolved = { power: undefined, cadence: undefined, open: false, heartRate: false }
    switch (type) {
      case targetType.open:
        result.open = true
        break
      case targetType.heartRate:
      case targetType.heartRateLap:
        result.heartRate = true
        break
      case targetType.cadence:
        if (low !== undefined && high !== undefined && (value === undefined || value === 0)) {
          const lo = Math.min(low, high)
          const hi = Math.max(low, high)
          result.cadence = lo === hi ? lo : { min: lo, max: hi }
        } else {
          const single = value ?? low ?? high
          if (single !== undefined && single > 0) result.cadence = single
          else result.open = true
        }
        break
      case targetType.power:
      case targetType.power3s:
      case targetType.power10s:
      case targetType.power30s:
      case targetType.powerLap:
        result.power = this.power(value, low, high, number)
        if (result.power === undefined) result.open = true
        break
      case targetType.speed:
      case targetType.speedLap:
        return fail({ kind: 'unsupportedStep', number, reason: { kind: 'target', target: 'speed' } })
      case targetType.grade:
        return fail({ kind: 'unsupportedStep', number, reason: { kind: 'target', target: 'grade' } })
      case targetType.resistance:
        return fail({ kind: 'unsupportedStep', number, reason: { kind: 'target', target: 'resistance' } })
      case targetType.swimStroke:
        return fail({ kind: 'unsupportedStep', number, reason: { kind: 'target', target: 'swimStroke' } })
      default:
        return fail({ kind: 'unsupportedStep', number, reason: { kind: 'target', target: 'other' } })
    }
    return result
  }

  /** A power target as a share of FTP (1.0 is FTP), or undefined when it is open. */
  private power(value: number | undefined, low: number | undefined, high: number | undefined, number: number): number | undefined {
    if ((low !== undefined || high !== undefined) && (value === undefined || value === 0)) {
      const shares = [low, high].filter((raw): raw is number => raw !== undefined).map((raw) => this.share(raw, number))
      return shares.reduce((total, share) => total + share, 0) / shares.length
    }
    if (value === undefined || !(value > 0)) return undefined
    if (value >= 1 && value <= 7) {
      if (value === zoneCount) return FitWorkoutImport.zoneSevenTarget
      const lower = value === 1 ? 0 : (cogganUpperPercents[value - 2] as number)
      return (lower + (cogganUpperPercents[value - 1] as number)) / 2 / 100
    }
    if (value >= 8 && value <= 10) return fail({ kind: 'unsupportedStep', number, reason: { kind: 'powerZone', zone: value } })
    return fail({ kind: 'unsupportedStep', number, reason: { kind: 'powerTarget' } })
  }

  /** A custom power value: 0…1000 is a percent of FTP, above 1000 is watts plus 1000. */
  private share(raw: number, number: number): number {
    if (raw <= 1000) return raw / 100
    const ftpWatts = this.ftpWatts
    if (ftpWatts === null || !Number.isFinite(ftpWatts) || !(ftpWatts > 0)) return fail({ kind: 'ftpRequired' })
    this.ftpUsed = Math.round(ftpWatts)
    this.note('wattsConverted', number)
    return (raw - 1000) / ftpWatts
  }
}

function intensityTarget(intensity: number | undefined): number {
  return intensity !== undefined && easyIntensities.has(intensity) ? FitWorkoutImport.restTarget : FitWorkoutImport.activeTarget
}
