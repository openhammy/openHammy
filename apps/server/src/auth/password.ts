import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

// scrypt from node:crypto. The stored form carries its own cost, so raising it later still verifies
// the old hashes: "scrypt$N$r$p$salt$hash" with the salt and hash in base64.

const KEY_LENGTH = 32
const BLOCK = 8
const PARALLEL = 1
const MAXIMUM_COST = 2 ** 20

function derive(password: string, salt: Buffer, cost: number, block: number, parallel: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N: cost, r: block, p: parallel, maxmem: 256 * cost * block }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPassword(password: string, cost: number): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, cost, BLOCK, PARALLEL)
  return `scrypt$${cost}$${BLOCK}$${PARALLEL}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [cost, block, parallel] = [Number(parts[1]), Number(parts[2]), Number(parts[3])] as [number, number, number]
  if (![cost, block, parallel].every(Number.isInteger)) return false
  if (cost < 2 || cost > MAXIMUM_COST || (cost & (cost - 1)) !== 0 || block < 1 || block > 32 || parallel < 1 || parallel > 16) return false
  const expected = Buffer.from(parts[5]!, 'base64')
  if (expected.length !== KEY_LENGTH) return false
  const actual = await derive(password, Buffer.from(parts[4]!, 'base64'), cost, block, parallel)
  return timingSafeEqual(actual, expected)
}
