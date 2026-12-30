/**
 * 短 id 生成：KB-xxxxxx（条目）/ B-xxxxxx（看板）。
 * 6 位小写 base32（去掉了 0/1/i/l/o 等易混字符），由 crypto.randomBytes 生成。
 */
import { randomBytes } from 'node:crypto'

const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'

export function randomBase32(len: number): string {
  const bytes = randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i]! % ALPHABET.length]!
  return out
}

export function newItemId(): string {
  return `KB-${randomBase32(6)}`
}

export function newBoardId(): string {
  return `B-${randomBase32(6)}`
}

export function newMigrationId(): string {
  return `M-${randomBase32(10)}`
}

export function newEventKey(): string {
  return `E-${randomBase32(16)}`
}
