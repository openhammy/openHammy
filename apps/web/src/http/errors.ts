import { BackendError } from '../auth/backend'
import { ProfileBackendError } from '../profile/backend'
import { HttpError } from './client'

/** The same failure as the error the stores of Library, Plan, History and the account understand. */
export function toBackendError(error: unknown): unknown {
  return error instanceof HttpError ? new BackendError(error.code) : error
}

/** The same failure as the error Profile understands. */
export function toProfileError(error: unknown): unknown {
  return error instanceof HttpError ? new ProfileBackendError(error.code) : error
}

/** Runs `work`, turning the http layer's errors into `BackendError`s. */
export async function asBackend<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw toBackendError(error)
  }
}

/** Runs `work`, turning the http layer's errors into `ProfileBackendError`s. */
export async function asProfile<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw toProfileError(error)
  }
}
