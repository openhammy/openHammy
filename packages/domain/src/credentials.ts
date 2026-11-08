// Client-side checks on the household password, so a clear message appears before anything is sent.
// The server enforces its own minimum too; keep the two equal.

export const MINIMUM_PASSWORD_LENGTH = 8
/** A generous bound, so a request can't carry an unbounded body. The server hashes with scrypt, which has no 72-byte limit. */
export const MAXIMUM_PASSWORD_BYTES = 256

export type CredentialErrorKind = 'emptyPassword' | 'passwordTooShort' | 'passwordTooLong'

export class CredentialError extends Error {
  readonly kind: CredentialErrorKind

  constructor(kind: CredentialErrorKind) {
    super(credentialMessage(kind))
    this.name = 'CredentialError'
    this.kind = kind
  }
}

export function credentialMessage(kind: CredentialErrorKind): string {
  switch (kind) {
    case 'emptyPassword':
      return 'Enter the household password.'
    case 'passwordTooShort':
      return `Use a password of at least ${MINIMUM_PASSWORD_LENGTH} characters.`
    case 'passwordTooLong':
      return `Use a password of at most ${MAXIMUM_PASSWORD_BYTES} bytes.`
  }
}

/** Characters the way a rider counts them (an emoji or an accented letter is one). */
function characterCount(text: string): number {
  let count = 0
  for (const _ of new Intl.Segmenter().segment(text)) count += 1
  return count
}

/** Passwords are never trimmed or altered: what the rider typed is what is sent. */
export function validateNewPassword(password: string): void {
  if (characterCount(password) < MINIMUM_PASSWORD_LENGTH) {
    throw new CredentialError('passwordTooShort')
  }
  if (new TextEncoder().encode(password).length > MAXIMUM_PASSWORD_BYTES) {
    throw new CredentialError('passwordTooLong')
  }
}

/** Signing in only needs something to send; the server judges it. */
export function requirePassword(password: string): void {
  if (password === '') throw new CredentialError('emptyPassword')
}
