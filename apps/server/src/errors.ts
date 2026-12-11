import type { ContentfulStatusCode } from 'hono/utils/http-status'

/** A refusal the client can read: an HTTP status and a machine-readable code, never anything the rider typed. */
export class ApiError extends Error {
  readonly status: ContentfulStatusCode
  readonly code: string
  readonly headers: Record<string, string>

  constructor(status: ContentfulStatusCode, code: string, headers: Record<string, string> = {}) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.headers = headers
  }
}

export const badRequest = (code: string): ApiError => new ApiError(400, code)
export const notFound = (code: string): ApiError => new ApiError(404, code)
export const conflict = (code: string): ApiError => new ApiError(409, code)
export const forbidden = (code: string): ApiError => new ApiError(403, code)
