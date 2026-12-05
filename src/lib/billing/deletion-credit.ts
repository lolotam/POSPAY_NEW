// Account credit earned when a company is deleted mid-plan.
// Kept pure (no DB access) so the DELETE route can compute it from a row it has
// locked inside the delete transaction, and so it can be unit-tested directly.

const MS_PER_DAY = 1000 * 60 * 60 * 24

export interface DeletionCreditSubscription {
  status: string
  tierId: string | null
  billingCycle: string | null
  trialEndsAt: Date | null
  currentPeriodEnd: Date | null
  /** True when the plan costs nothing (see isFreeSubscription): a free plan carries over as trial time. */
  isFree?: boolean
}

export interface DeletionCredit {
  tierId: string
  billingCycle: string
  type: 'trial' | 'paid'
  remainingDays: number
  originalEnd: Date
}

/**
 * Returns the credit a deleted company's subscription leaves behind, or null
 * when there is nothing to carry over (inactive status, no end date, no tier,
 * or no full day remaining).
 */
export function computeDeletionCredit(
  subscription: DeletionCreditSubscription,
  now: Date,
): DeletionCredit | null {
  let endDate: Date | null = null
  let type: 'trial' | 'paid'

  if (subscription.status === 'trial' && subscription.trialEndsAt) {
    endDate = new Date(subscription.trialEndsAt)
    type = 'trial'
  } else if (
    (subscription.status === 'active' || subscription.status === 'past_due') &&
    subscription.currentPeriodEnd
  ) {
    endDate = new Date(subscription.currentPeriodEnd)
    // An admin-reactivated trial runs 'active' on the zero-price tier: that time was never
    // paid for, so it carries over as trial time, never as a paid credit.
    type = subscription.isFree ? 'trial' : 'paid'
  } else {
    return null
  }

  const remainingDays = Math.max(0, Math.ceil((endDate.getTime() - now.getTime()) / MS_PER_DAY))
  if (remainingDays <= 0 || !subscription.tierId) return null

  return {
    tierId: subscription.tierId,
    billingCycle: subscription.billingCycle || 'monthly',
    type,
    remainingDays,
    originalEnd: endDate,
  }
}

/**
 * Whether a stored credit can still build a company. A credit ends where the deleted plan
 * ended: once that date has passed it carries nothing over, and a trial credit without an
 * end date never counts.
 */
export function isUsableCredit(
  credit: { type: string; originalEnd: Date | string | null } | null | undefined,
  now: Date,
): boolean {
  if (!credit) return false
  if (!credit.originalEnd) return credit.type !== 'trial'
  return new Date(credit.originalEnd).getTime() > now.getTime()
}
