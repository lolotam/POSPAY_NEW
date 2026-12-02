import { timingSafeEqual } from 'crypto'

/**
 * Constant-time comparison of a received secret against the expected one.
 * Returns false when the expected secret is missing/empty, the received value
 * is not a string, or the lengths differ (timingSafeEqual requires equal lengths).
 */
function secretsMatch(
  expected: string | undefined,
  received: string | string[] | null | undefined
): boolean {
  if (!expected || typeof received !== 'string') return false

  const expectedBuffer = Buffer.from(expected)
  const receivedBuffer = Buffer.from(received)
  if (expectedBuffer.length !== receivedBuffer.length) return false

  return timingSafeEqual(expectedBuffer, receivedBuffer)
}

/**
 * Constant-time check of the shared secret sent in internal request headers.
 * INTERNAL_API_SECRET is provisioned at startup by server.ts; it is read per call
 * so every bundle sees the value server.ts set on process.env.
 */
export function isValidInternalSecret(received: string | string[] | undefined): boolean {
  return secretsMatch(process.env.INTERNAL_API_SECRET, received)
}

/**
 * Constant-time check of a cron route's `Authorization: Bearer <CRON_SECRET>` header.
 * CRON_SECRET is read per call; an unset or empty secret never authorizes a request.
 */
export function isValidCronAuthorization(authorizationHeader: string | null | undefined): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) return false
  return secretsMatch(`Bearer ${cronSecret}`, authorizationHeader)
}
