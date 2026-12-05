// The tenant's planExpiresAt mirrors its subscription's period end, so the company login
// (lib/auth) can refuse a plan that ran out. Kept pure so every writer and the login check
// share one rule.

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Days a paid plan keeps working after its period ends before it locks. */
export const SUBSCRIPTION_GRACE_DAYS = 3

/**
 * The planExpiresAt a tenant should carry for a subscription in this state. A trial's end
 * lives on the subscription only (the cron locks it), so trials carry none.
 */
export function planExpiresAtFor(status: string, currentPeriodEnd: Date | null | undefined): Date | null {
  if (status === 'trial') return null
  return currentPeriodEnd ? new Date(currentPeriodEnd) : null
}

/** True once a plan is past its end and the grace period, so the company login must refuse it. */
export function isPlanPastGrace(planExpiresAt: Date | string | null | undefined, now: Date): boolean {
  if (!planExpiresAt) return false
  return new Date(planExpiresAt).getTime() + SUBSCRIPTION_GRACE_DAYS * MS_PER_DAY < now.getTime()
}
