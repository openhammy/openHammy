import { stdin, stderr } from 'node:process'
import { revokeAllTokens } from './ai/tokens'
import { checkNewPassword, readHousehold, replacePassword } from './auth/household'
import { endSessions } from './auth/sessions'
import type { Config } from './config'
import { ApiError } from './errors'
import { openDatabase } from './db'

/** Reads a line without showing it (a terminal), or all of standard input (a pipe). */
async function readSecret(prompt: string, fromStdin: boolean): Promise<string> {
  if (fromStdin || !stdin.isTTY) {
    const chunks: Buffer[] = []
    for await (const chunk of stdin) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/u, '')
  }
  stderr.write(prompt)
  return new Promise((resolve) => {
    let typed = ''
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    const onData = (chunk: string): void => {
      for (const character of chunk) {
        if (character === '\r' || character === '\n' || character === '\u0004') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          stderr.write('\n')
          resolve(typed)
          return
        }
        if (character === '\u0003') {
          stdin.setRawMode(false)
          stderr.write('\n')
          process.exit(130)
        }
        if (character === '\u007f' || character === '\b') typed = Array.from(typed).slice(0, -1).join('')
        else typed += character
      }
    }
    stdin.on('data', onData)
  })
}

/**
 * `openhammy reset-password`: for a household that forgot its password. There is no email; whoever
 * can run this on the server can choose a new one. Every browser is signed out, so each signs in
 * again with the new password. The server may be running meanwhile.
 */
export async function resetPassword(config: Config, options: { fromStdin: boolean }): Promise<number> {
  const db = openDatabase(config.dataDir)
  try {
    if (readHousehold(db) === null) {
      console.error('No household password has been set yet. Open openHammy in a browser and create one there.')
      return 1
    }
    const password = await readSecret('New household password: ', options.fromStdin)
    if (!options.fromStdin && stdin.isTTY) {
      const again = await readSecret('Type it again: ', false)
      if (again !== password) {
        console.error("The two passwords aren't the same. Nothing was changed.")
        return 1
      }
    }
    let valid: string
    try {
      valid = checkNewPassword(password)
    } catch (error) {
      console.error(error instanceof ApiError && error.code === 'password_too_long' ? 'That password is too long. Nothing was changed.' : 'Use a password of at least 8 characters. Nothing was changed.')
      return 1
    }
    await replacePassword(db, valid, config.scryptCost, new Date())
    const signedOut = endSessions(db)
    const revoked = revokeAllTokens(db)
    console.log(
      `The household password was changed. ${signedOut} signed-in browser${signedOut === 1 ? ' was' : 's were'} signed out` +
        `${revoked === 0 ? '.' : ` and ${revoked} AI access token${revoked === 1 ? ' was' : 's were'} revoked.`}`,
    )
    return 0
  } finally {
    db.close()
  }
}
