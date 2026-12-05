import { and, asc, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { planPriceHistory, subscriptionPlans, tenants } from '@/lib/db/schema'
import { compareMoney, compareMoneyExact, toDbAmount, type MoneyInput } from '@/lib/money'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'

export const STANDARD_PLAN_CODE = 'standard'
const YEARLY_GRACE_WINDOW_MS = 14 * 24 * 60 * 60 * 1000

export type DbReader = Pick<typeof db, 'select'>

export class PlanChangedError extends Error {
  readonly code = 'PLAN_CHANGED'
  constructor(message = 'The plan was changed by someone else; reload') {
    super(message)
    this.name = 'PlanChangedError'
  }
}

export interface CurrentPlan {
  id: string
  priceYearly: string
  currency: string
  fileStorageCapBytes: number
  version: number
  updatedAt: Date
}

export interface CurrentPlanPrice {
  amount: string
  currency: string
}

export interface UpdatePlanInput {
  priceYearly?: string | number
  fileStorageCapBytes?: number
  changedBy?: string | null
  expectedVersion: number
}

const PRICE_PATTERN = /^\d+(\.\d{1,3})?$/
export const AMOUNT_INTEGER_DIGITS = 11

function parseValidPriceYearly(priceYearly: string | number, currency: string): string {
  const raw = typeof priceYearly === 'number'
    ? (Number.isFinite(priceYearly) ? String(priceYearly) : '')
    : priceYearly.trim()

  if (!PRICE_PATTERN.test(raw)) {
    throw new Error('Yearly price must be a positive number with at most 3 decimals')
  }
  if (compareMoneyExact(raw, '0') <= 0) {
    throw new Error('Yearly price must be greater than zero')
  }

  return toDbAmount(raw, currency, AMOUNT_INTEGER_DIGITS)
}

function validateFileStorageCapBytes(capBytes: number): number {
  if (typeof capBytes !== 'number' || !Number.isSafeInteger(capBytes) || capBytes < 0) {
    throw new Error('File storage cap must be a non-negative integer')
  }
  return capBytes
}

/**
 * Returns the single active platform subscription plan (`standard`).
 * Throws if the plan row is missing.
 */
export async function getCurrentPlan(client: DbReader = db): Promise<CurrentPlan> {
  const [plan] = await client
    .select({
      id: subscriptionPlans.id,
      priceYearly: subscriptionPlans.priceYearly,
      currency: subscriptionPlans.currency,
      fileStorageCapBytes: subscriptionPlans.fileStorageCapBytes,
      version: subscriptionPlans.version,
      updatedAt: subscriptionPlans.updatedAt,
    })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, STANDARD_PLAN_CODE))
    .limit(1)

  if (!plan) {
    throw new Error(`Subscription plan "${STANDARD_PLAN_CODE}" is not configured`)
  }

  return plan
}

/**
 * Returns the current yearly plan price and currency from the database.
 */
export async function getCurrentPlanPrice(client: DbReader = db): Promise<CurrentPlanPrice> {
  const plan = await getCurrentPlan(client)
  return {
    amount: plan.priceYearly,
    currency: plan.currency,
  }
}

function matchesYearlyAmount(amount: MoneyInput, candidate: string): boolean {
  try {
    return (
      compareMoney(amount, candidate, PLATFORM_BILLING_CURRENCY) === 0 &&
      compareMoneyExact(amount, candidate) === 0
    )
  } catch {
    return false
  }
}

/**
 * Returns true if `amount` equals (exact 3 decimals in platform currency) the current yearly
 * plan price or any yearly plan price that was in effect at some moment during the last 14 days.
 */
export interface YearlyPriceAcceptance {
  /** The yearly plan price that was in effect at that moment, in the platform currency. */
  priceAt: string
  /** Every yearly price that was acceptable for a deposit submitted at that moment. */
  acceptableAmounts: string[]
}

/**
 * Returns the yearly plan prices that were acceptable for a deposit submitted at `at`:
 * the price in effect at that moment and every price that was in effect during the 14 days
 * before it. This is the rule the submission path uses, with the deposit's own creation
 * time as "now", so a deposit written at an old price still matches after the price moved.
 */
export async function getYearlyPriceAcceptance(
  at: Date,
  client: DbReader = db
): Promise<YearlyPriceAcceptance> {
  const plan = await getCurrentPlan(client)

  if (plan.currency !== PLATFORM_BILLING_CURRENCY) {
    return { priceAt: plan.priceYearly, acceptableAmounts: [] }
  }

  const changes = await client
    .select({
      oldValue: planPriceHistory.oldValue,
      newValue: planPriceHistory.newValue,
      changedAt: planPriceHistory.changedAt,
    })
    .from(planPriceHistory)
    .where(
      and(
        eq(planPriceHistory.planId, plan.id),
        eq(planPriceHistory.field, 'price_yearly'),
        isNotNull(planPriceHistory.oldValue)
      )
    )
    .orderBy(asc(planPriceHistory.changedAt))

  const cutoff = new Date(at.getTime() - YEARLY_GRACE_WINDOW_MS)

  // The price in effect at that moment: the newest change before it, or the price the
  // first change replaced when every change came later.
  const changesBefore = changes.filter((row) => row.changedAt.getTime() <= at.getTime())
  const priceAt = changesBefore.length > 0
    ? changesBefore[changesBefore.length - 1].newValue ?? plan.priceYearly
    : changes.length > 0
      ? changes[0].oldValue ?? plan.priceYearly
      : plan.priceYearly

  // Every price that was in effect during the 14 days before it.
  const amounts = new Set<string>([priceAt])
  for (const row of changes) {
    const changedAt = row.changedAt.getTime()
    if (changedAt > cutoff.getTime() && changedAt <= at.getTime()) {
      if (row.oldValue) amounts.add(row.oldValue)
      if (row.newValue) amounts.add(row.newValue)
    }
  }

  return { priceAt, acceptableAmounts: [...amounts] }
}

/**
 * Returns true if `amount` equals (exact 3 decimals in platform currency) the current yearly
 * plan price or any yearly plan price that was in effect at some moment during the last 14 days.
 */
export async function isAcceptableYearlyAmount(
  amount: MoneyInput,
  now: Date = new Date(),
  client: DbReader = db
): Promise<boolean> {
  try {
    if (compareMoneyExact(amount, '0') <= 0) return false
  } catch {
    return false
  }

  const { acceptableAmounts } = await getYearlyPriceAcceptance(now, client)

  return acceptableAmounts.some((candidate) => matchesYearlyAmount(amount, candidate))
}

/**
 * Returns the yearly plan price that `amount` matches at `now`, or null when it matches none.
 *
 * This is the price a deposit was accepted for. It is stored with the deposit, so the admin
 * list keeps showing the reference price that was accepted at submission, long after the
 * 14-day window of the price history has passed.
 */
export async function matchAcceptableYearlyAmount(
  amount: MoneyInput,
  now: Date = new Date(),
  client: DbReader = db
): Promise<string | null> {
  try {
    if (compareMoneyExact(amount, '0') <= 0) return null
  } catch {
    return null
  }

  const { acceptableAmounts } = await getYearlyPriceAcceptance(now, client)

  return acceptableAmounts.find((candidate) => matchesYearlyAmount(amount, candidate)) ?? null
}

/**
 * Updates the standard yearly plan price and/or default file storage cap
 * inside a transaction with FOR NO KEY UPDATE locking, recording one history row per changed field.
 */
export async function updatePlan({
  priceYearly,
  fileStorageCapBytes,
  changedBy = null,
  expectedVersion,
}: UpdatePlanInput): Promise<CurrentPlan> {
  if (priceYearly === undefined && fileStorageCapBytes === undefined) {
    throw new Error('Nothing to update on subscription plan')
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: subscriptionPlans.id,
        priceYearly: subscriptionPlans.priceYearly,
        currency: subscriptionPlans.currency,
        fileStorageCapBytes: subscriptionPlans.fileStorageCapBytes,
        version: subscriptionPlans.version,
        updatedAt: subscriptionPlans.updatedAt,
      })
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, STANDARD_PLAN_CODE))
      .for('no key update')

    if (!current) {
      throw new Error(`Subscription plan "${STANDARD_PLAN_CODE}" is not configured`)
    }

    if (!Number.isInteger(expectedVersion) || current.version !== expectedVersion) {
      throw new PlanChangedError('The plan was changed by someone else; reload')
    }

    const updates: Partial<typeof subscriptionPlans.$inferInsert> = {}
    const historyEntries: Array<{
      planId: string
      field: 'price_yearly' | 'file_storage_cap_bytes'
      oldValue: string
      newValue: string
      changedBy: string | null
    }> = []

    if (priceYearly !== undefined) {
      const normalizedPrice = parseValidPriceYearly(priceYearly, current.currency)
      if (compareMoneyExact(normalizedPrice, current.priceYearly) !== 0) {
        updates.priceYearly = normalizedPrice
        historyEntries.push({
          planId: current.id,
          field: 'price_yearly',
          oldValue: current.priceYearly,
          newValue: normalizedPrice,
          changedBy,
        })
      }
    }

    if (fileStorageCapBytes !== undefined) {
      const validatedCap = validateFileStorageCapBytes(fileStorageCapBytes)
      if (validatedCap !== current.fileStorageCapBytes) {
        updates.fileStorageCapBytes = validatedCap
        historyEntries.push({
          planId: current.id,
          field: 'file_storage_cap_bytes',
          oldValue: String(current.fileStorageCapBytes),
          newValue: String(validatedCap),
          changedBy,
        })
      }
    }

    if (historyEntries.length === 0) {
      return current
    }

    const now = new Date()
    const [updated] = await tx
      .update(subscriptionPlans)
      .set({
        ...updates,
        version: current.version + 1,
        updatedBy: changedBy,
        updatedAt: now,
      })
      .where(eq(subscriptionPlans.id, current.id))
      .returning({
        id: subscriptionPlans.id,
        priceYearly: subscriptionPlans.priceYearly,
        currency: subscriptionPlans.currency,
        fileStorageCapBytes: subscriptionPlans.fileStorageCapBytes,
        version: subscriptionPlans.version,
        updatedAt: subscriptionPlans.updatedAt,
      })

    await tx.insert(planPriceHistory).values(
      historyEntries.map((entry) => ({
        ...entry,
        changedAt: now,
      }))
    )

    return updated
  })
}

/**
 * Returns the effective file storage cap in bytes for a tenant:
 * tenant override if set, otherwise the standard plan's default cap.
 */
export async function getFileStorageCapBytes(
  tenantId: string,
  client: DbReader = db
): Promise<number> {
  const [[tenant], plan] = await Promise.all([
    client
      .select({ fileStorageCapOverrideBytes: tenants.fileStorageCapOverrideBytes })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1),
    getCurrentPlan(client),
  ])

  return tenant?.fileStorageCapOverrideBytes ?? plan.fileStorageCapBytes
}

/**
 * Returns the start and end of the next yearly billing period.
 * There is one billing cycle only: yearly.
 */
export function getNextPeriodDates(startDate: Date): { periodStart: Date; periodEnd: Date } {
  const periodStart = new Date(startDate)
  const periodEnd = new Date(startDate)
  periodEnd.setFullYear(periodEnd.getFullYear() + 1)
  return { periodStart, periodEnd }
}

/**
 * Returns the start and end of a billing period of `months` months.
 * The day is clamped to the last day of a shorter month (31 Jan + 1 month = 28/29 Feb).
 * A legacy monthly checkout is granted one month, not the yearly period.
 */
export function getPeriodDates(startDate: Date, months: number): { periodStart: Date; periodEnd: Date } {
  const periodStart = new Date(startDate)
  const periodEnd = new Date(startDate)
  const day = periodEnd.getDate()
  periodEnd.setDate(1)
  periodEnd.setMonth(periodEnd.getMonth() + months)
  const lastDay = new Date(periodEnd.getFullYear(), periodEnd.getMonth() + 1, 0).getDate()
  periodEnd.setDate(Math.min(day, lastDay))
  return { periodStart, periodEnd }
}
