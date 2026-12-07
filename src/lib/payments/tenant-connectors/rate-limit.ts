/**
 * The rate limit of the test of a connection.
 *
 * A test of a connection is a call to the provider: five of them a minute for
 * one company is enough for a person who is setting a connection up, and it
 * keeps a company from spending the quota of its provider by accident.
 *
 * The counter lives in the memory of the process. It is a limit and not a
 * quota of money, so a restart that forgets it is not a loss; a company that
 * runs on two instances gets two counters, which is the price of not adding a
 * table for it.
 */

/** How many tests a company may do in one minute. */
export const CONNECTION_TEST_LIMIT = 5

/** The length of the window of the limit, in milliseconds. */
export const CONNECTION_TEST_WINDOW_MS = 60 * 1000

/** The moments of the tests of every company, per process. */
const buckets = new Map<string, number[]>()

/**
 * Whether the company may test a connection now, and how long it has to wait.
 */
export function checkConnectionTestLimit(tenantId: string, now: number = Date.now()): {
  limited: boolean
  retryAfterMs: number
} {
  const windowStart = now - CONNECTION_TEST_WINDOW_MS
  const moments = (buckets.get(tenantId) ?? []).filter((moment) => moment > windowStart)
  buckets.set(tenantId, moments)

  if (moments.length < CONNECTION_TEST_LIMIT) {
    return { limited: false, retryAfterMs: 0 }
  }

  const oldest = moments[0]
  return { limited: true, retryAfterMs: Math.max(0, oldest + CONNECTION_TEST_WINDOW_MS - now) }
}

/**
 * Counts one test of the company.
 */
export function recordConnectionTest(tenantId: string, now: number = Date.now()): void {
  const windowStart = now - CONNECTION_TEST_WINDOW_MS
  const moments = (buckets.get(tenantId) ?? []).filter((moment) => moment > windowStart)
  moments.push(now)
  buckets.set(tenantId, moments)
}

/**
 * Checks the limit of the company and counts the test when it is allowed.
 *
 * It returns the wait when the company has to wait: the answer of the route
 * is then 429 with the number of seconds the company has to wait.
 */
export function consumeConnectionTestQuota(
  tenantId: string,
  now: number = Date.now(),
): { limited: boolean; retryAfterMs: number } {
  const check = checkConnectionTestLimit(tenantId, now)
  if (check.limited) return check
  recordConnectionTest(tenantId, now)
  return check
}

/** Test-only: forgets the counters of every company. */
export function resetConnectionTestLimiter(): void {
  buckets.clear()
}
