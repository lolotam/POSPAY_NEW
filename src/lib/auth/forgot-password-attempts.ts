/**
 * The allowance of the public recovery routes.
 *
 * A recovery request must not tell the caller whether the address owns an
 * account, so the answer of the route cannot depend on how many requests the
 * address made. The allowance is therefore counted before the answer is
 * written, and the work it allows happens after the answer.
 *
 * The counter lives in the memory of the process, like the one it replaces:
 * no new service, no persistent storage, no deployment configuration.
 */

/** How many requests one recovery identity may make in one window. */
export const FORGOT_PASSWORD_LIMIT = 3

/** The length of the window of the allowance, one hour. */
export const FORGOT_PASSWORD_WINDOW_MS = 60 * 60 * 1000

/** How often the expired entries are swept, five minutes. */
export const FORGOT_PASSWORD_CLEANUP_INTERVAL_MS = 5 * 60 * 1000

/**
 * The decision of one reservation.
 *
 * The decision is the whole truth about the attempt: a refused attempt is
 * counted, and it is never refunded.
 */
export interface ForgotPasswordAttemptDecision {
  /** True when the request may run the recovery work. */
  allowed: boolean
}

export interface ForgotPasswordAttemptsOptions {
  /** How many requests one identity may make in one window. */
  limit?: number
  /** The length of the window of the allowance. */
  windowMs?: number
  /** How often the expired entries are swept. */
  cleanupIntervalMs?: number
  /** The moment the instance starts, so the first sweep waits a full interval. */
  now?: number
}

/** One identity inside its window. */
interface AttemptEntry {
  /** How many attempts the identity made in the window. */
  count: number
  /** The moment the window of the identity ends. */
  resetAt: number
}

/**
 * The allowance of a family of recovery identities.
 *
 * Every instance owns its own map, so the recovery of an account and the
 * recovery of a member of a company never share a counter.
 */
export interface ForgotPasswordAttempts {
  /**
   * Reserve one attempt of one identity, synchronously.
   *
   * The reservation never waits: the count of the identity is read and
   * written in one uninterrupted step, so concurrent requests cannot pass
   * the allowance between them.
   *
   * A refused attempt neither increments the count nor extends the window:
   * a refused request stays refused until the window of the identity ends.
   *
   * @param key The identity of the request, the address and the company.
   * @param now The current moment, in milliseconds.
   */
  reserve(key: string, now: number): ForgotPasswordAttemptDecision
  /**
   * Sweep the entries whose window ended.
   *
   * The sweep runs from the deferred work of the route, so it never delays
   * an answer. It runs at most once per interval, and it never removes an
   * entry whose window is still open.
   *
   * @param now The current moment, in milliseconds.
   */
  cleanup(now: number): void
  /** How many identities the instance holds. */
  size(): number
}

/**
 * Build the allowance of a family of recovery identities.
 *
 * @param options The size of the window, the size of the allowance and the
 *   cadence of the sweep. The defaults are the ones of the public recovery
 *   routes: three requests per identity per hour.
 */
export function createForgotPasswordAttempts(
  options: ForgotPasswordAttemptsOptions = {},
): ForgotPasswordAttempts {
  const limit = options.limit ?? FORGOT_PASSWORD_LIMIT
  const windowMs = options.windowMs ?? FORGOT_PASSWORD_WINDOW_MS
  const cleanupIntervalMs = options.cleanupIntervalMs ?? FORGOT_PASSWORD_CLEANUP_INTERVAL_MS

  const attempts = new Map<string, AttemptEntry>()
  let lastCleanup = options.now ?? Date.now()

  function reserve(key: string, now: number): ForgotPasswordAttemptDecision {
    const entry = attempts.get(key)

    if (entry) {
      if (now < entry.resetAt) {
        // The window is still open. A refused attempt changes nothing: it
        // neither counts another attempt nor moves the end of the window.
        if (entry.count >= limit) {
          return { allowed: false }
        }
        entry.count += 1
        return { allowed: true }
      }
    }

    // The window ended, or the identity is new: the allowance starts again.
    attempts.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true }
  }

  function cleanup(now: number): void {
    if (now - lastCleanup <= cleanupIntervalMs) return
    lastCleanup = now

    for (const key of attempts.keys()) {
      // The entry is read again before it is removed: a window that is
      // still open must survive the sweep.
      const current = attempts.get(key)
      if (current && now > current.resetAt) {
        attempts.delete(key)
      }
    }
  }

  return {
    reserve,
    cleanup,
    size: () => attempts.size,
  }
}
