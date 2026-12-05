import { createHash } from 'crypto'

/**
 * sha256 hex of the trimmed, lower-cased email. The email is hashed so neither the rate-limit
 * bucket keys nor the admin device cookie ever store it in the clear.
 */
export function hashEmail(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
}
