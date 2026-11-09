import {
  type FtpEntry,
  type ProfileDetails,
  type UnitSystem,
  answerHeartRateConsent,
  detailsEqual,
  emptyDetails,
  eraseHeartRate,
  isSavableFtp,
  kilogramsFromTyped,
  mergeDetails,
  newWeightEntry,
  savesHeartRate,
  timestampOf,
  withGoals,
  withUnit,
  withWeight,
  withoutWeight,
  DetailsError,
  FTP_RANGE_MESSAGE,
} from '@openhammy/domain'
import { type ProfileBackend, ProfileBackendError } from './backend'
import { describeProfileError } from './errors'
import { ErasureIncomplete, type ErasureProgress, eraseRideHeartRates } from './heartRateErasure'

/** Which part of the page a message belongs under. */
export type MessageSource = 'weight' | 'ftp' | 'goals' | 'units' | 'heartRate'

export interface ProfileState {
  readonly status: 'loading' | 'loaded' | 'failed'
  readonly details: ProfileDetails
  /** The server's revision of `details` (0 when the rider has no row yet). */
  readonly revision: number
  readonly ftp: readonly FtpEntry[]
  /** Something is being saved. */
  readonly saving: boolean
  /** Heart rate is being removed from the account's rides. */
  readonly erasing: ErasureProgress | null
  /** Why the last change was refused or failed, in words for the rider. */
  readonly error: string | null
  /** What the last change did that the rider should hear about (a deletion, say). */
  readonly notice: string | null
  /** The part of the page `error` and `notice` belong under. */
  readonly source: MessageSource | null
}

export interface ProfileStoreDeps {
  readonly backend: ProfileBackend
  readonly accountId: string
  readonly profileId: string
  readonly newId?: () => string
  readonly now?: () => Date
}

/** How many times a change is merged with other devices' before giving up. */
const MAXIMUM_ATTEMPTS = 6

/**
 * One rider's details and FTP history, loaded from the account and changed the way a second device
 * would change them: the whole details document is sent against the revision last
 * seen; when another device wrote first, the server answers with its version, the two are merged
 * field by field (`mergeDetails`) and sent again. Nothing is overwritten unseen. Changes run one at a time.
 */
export class ProfileStore {
  private state: ProfileState = {
    status: 'loading',
    details: emptyDetails,
    revision: 0,
    ftp: [],
    saving: false,
    erasing: null,
    error: null,
    notice: null,
    source: null,
  }
  private readonly listeners = new Set<() => void>()
  private readonly backend: ProfileBackend
  private readonly accountId: string
  private readonly profileId: string
  private readonly newId: () => string
  private readonly now: () => Date
  private queue: Promise<unknown> = Promise.resolve()

  constructor(deps: ProfileStoreDeps) {
    this.backend = deps.backend
    this.accountId = deps.accountId
    this.profileId = deps.profileId
    this.newId = deps.newId ?? (() => crypto.randomUUID())
    this.now = deps.now ?? (() => new Date())
  }

  getState = (): ProfileState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<ProfileState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** Runs `work` after the changes already under way. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => undefined)
    return next
  }

  // MARK: Loading

  async load(): Promise<void> {
    this.set({ status: 'loading', error: null })
    try {
      const [row, ftp] = await Promise.all([this.backend.fetchDetails(this.profileId), this.backend.fetchFtp(this.profileId)])
      this.set({ status: 'loaded', details: row?.details ?? emptyDetails, revision: row?.revision ?? 0, ftp })
    } catch (error) {
      this.set({ status: 'failed', error: describeProfileError(error) })
    }
  }



  /**
   * Reads the details and FTP again without showing a loading state, after the changes already under
   * way, so what another device wrote shows up and nothing being typed is overwritten. A failed
   * refresh keeps what is shown. Does nothing until the first load has finished.
   */
  refresh(): Promise<void> {
    return this.serial(async () => {
      if (this.state.status !== 'loaded') return
      try {
        const [row, ftp] = await Promise.all([this.backend.fetchDetails(this.profileId), this.backend.fetchFtp(this.profileId)])
        const details = row?.details ?? emptyDetails
        const revision = row?.revision ?? 0
        const changed = revision !== this.state.revision || !detailsEqual(details, this.state.details) || ftp.length !== this.state.ftp.length
        if (changed) this.set({ details, revision, ftp })
      } catch {
        // The next pull tries again.
      }
    })
  }

  // MARK: Details

  /**
   * Applies `change` to the details and sends them, merging with whatever another device wrote first.
   * Returns whether the change reached the account; on false `error` says why.
   */
  update(change: (details: ProfileDetails) => ProfileDetails, source: MessageSource): Promise<boolean> {
    return this.serial(async () => {
      this.set({ saving: true, error: null, notice: null, source })
      try {
        await this.send(change)
        this.set({ saving: false })
        return true
      } catch (error) {
        this.set({ saving: false, error: describeProfileError(error) })
        return false
      }
    })
  }

  private async send(change: (details: ProfileDetails) => ProfileDetails): Promise<void> {
    // The version both sides last agreed on: what this device read, then what the server last answered.
    let agreed = { revision: this.state.revision, details: this.state.details }
    let local = change(agreed.details)
    for (let attempt = 0; attempt < MAXIMUM_ATTEMPTS; attempt += 1) {
      if (detailsEqual(local, agreed.details)) {
        this.set({ details: agreed.details, revision: agreed.revision })
        return
      }
      const result = await this.backend.pushDetails(this.profileId, agreed.revision, local)
      if (result.status === 'ok') {
        // Read it back: the server keeps the later heart rate answer and the later deletion boundary, which may differ from what was sent.
        const row = await this.backend.fetchDetails(this.profileId)
        this.set({ details: row?.details ?? local, revision: row?.revision ?? result.revision })
        return
      }
      local = mergeDetails(agreed.details, local, result.current.details)
      agreed = result.current
      this.set({ details: agreed.details, revision: agreed.revision })
    }
    throw new ProfileBackendError('details_conflict')
  }

  setUnit(unit: UnitSystem): Promise<boolean> {
    return this.update((details) => withUnit(details, unit), 'units')
  }

  setGoals(goals: Iterable<string>): Promise<boolean> {
    return this.update((details) => withGoals(details, goals), 'goals')
  }

  /** A weight typed in `unit`, dated now. False, with the app's words in `error`, for one that isn't a plausible weight. */
  addWeight(typed: string, unit: UnitSystem): Promise<boolean> {
    const kilograms = kilogramsFromTyped(unit, typed)
    if (kilograms === null) {
      this.set({ error: new DetailsError('invalidWeight').message, notice: null, source: 'weight' })
      return Promise.resolve(false)
    }
    return this.update((details) => withWeight(details, newWeightEntry(kilograms, timestampOf(this.now()), this.newId())), 'weight')
  }

  removeWeight(id: string): Promise<boolean> {
    return this.update((details) => withoutWeight(details, id), 'weight')
  }

  // MARK: FTP

  /** Adds a measured FTP dated now. The entry is immutable once saved, like the app's. */
  addFtp(typed: string): Promise<boolean> {
    if (!isSavableFtp(typed)) {
      this.set({ error: FTP_RANGE_MESSAGE, notice: null, source: 'ftp' })
      return Promise.resolve(false)
    }
    return this.serial(async () => {
      this.set({ saving: true, error: null, notice: null, source: 'ftp' })
      try {
        const entry: FtpEntry = { id: this.newId(), date: timestampOf(this.now()), watts: Number(typed) }
        await this.backend.addFtp(this.profileId, entry)
        this.set({ saving: false, ftp: await this.backend.fetchFtp(this.profileId) })
        return true
      } catch (error) {
        this.set({ saving: false, error: describeProfileError(error) })
        return false
      }
    })
  }

  /**
   * Adds the FTP a rider accepted from a test ride, dated `date`: the one way a suggestion reaches the
   * history (`FtpProfileWriter`). Unlike `addFtp` it throws when the entry is not saved, so the
   * acceptance is withdrawn with it; the profile's own error says why. The entry's id is the test
   * ride's, so accepting the same ride again (after a lost answer, say) is the same entry on the server.
   * Once saved, a failed refresh keeps the acceptance and shows the entry locally until the next pull.
   */
  addAcceptedFtp(watts: number, date: Date, rideId: string): Promise<FtpEntry> {
    return this.serial(async () => {
      this.set({ saving: true, error: null, notice: null, source: 'ftp' })
      const entry: FtpEntry = { id: rideId, date: timestampOf(date), watts }
      try {
        await this.backend.addFtp(this.profileId, entry)
      } catch (error) {
        this.set({ saving: false, error: describeProfileError(error) })
        throw error
      }
      try {
        this.set({ saving: false, ftp: await this.backend.fetchFtp(this.profileId) })
      } catch {
        this.set({ saving: false, ftp: [...this.state.ftp.filter((shown) => shown.id !== entry.id), entry] })
      }
      return entry
    })
  }

  // MARK: Heart rate

  /** Saves the rider's yes. A no from a rider who said yes is `withdrawHeartRate`; a no from one who never answered is recorded as it is. */
  async answerHeartRate(allowed: boolean): Promise<boolean> {
    if (!allowed && savesHeartRate(this.state.details)) return this.withdrawHeartRate()
    return this.update((details) => answerHeartRateConsent(details, allowed, timestampOf(this.now())), 'heartRate')
  }

  /** Turns saving off and deletes heart rate from the rides saved so far, here and in the account. */
  withdrawHeartRate(): Promise<boolean> {
    return this.erase(true)
  }

  /** While saving is off: deletes heart rate from the rides saved before the rider was asked, or that an earlier attempt missed. */
  deleteHeartRate(): Promise<boolean> {
    return this.erase(false)
  }

  private erase(isWithdrawal: boolean): Promise<boolean> {
    return this.serial(async () => {
      this.set({ saving: true, error: null, notice: null, source: 'heartRate' })
      try {
        const at = timestampOf(this.now())
        await this.send((details) => eraseHeartRate(details, at))
        const through = this.state.details.heartRateConsent?.erasedThrough ?? at
        this.set({ saving: false, erasing: { done: 0, total: 0 } })
        const result = await eraseRideHeartRates({
          backend: this.backend,
          accountId: this.accountId,
          profileId: this.profileId,
          through,
          onProgress: (progress) => this.set({ erasing: progress }),
        })
        this.set({
          erasing: null,
          notice:
            result.erased === 0
              ? isWithdrawal
                ? 'Saving heart rate is off. No saved ride had heart rate.'
                : 'No saved ride had heart rate.'
              : `Heart rate was deleted from ${result.erased} ride${result.erased === 1 ? '' : 's'}.`,
        })
        return true
      } catch (error) {
        const message =
          error instanceof ErasureIncomplete
            ? `${error.message} It is recorded, so choose Delete heart rate from past rides to finish.`
            : describeProfileError(error)
        this.set({ saving: false, erasing: null, error: message })
        return false
      }
    })
  }
}
