import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { planPriceHistory, subscriptionPlans, tenants } from '@/lib/db/schema'
import { compareMoneyExact, toDbAmount } from '@/lib/money'

export const STANDARD_PLAN_CODE = 'standard'

type DbReader = Pick<typeof db, 'select'>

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
  expectedUpdatedAt?: string | Date
}

const PRICE_PATTERN = /^\d+(\.\d{1,3})?$/
const PRICE_COLUMN_INTEGER_DIGITS = 11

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

  return toDbAmount(raw, currency, PRICE_COLUMN_INTEGER_DIGITS)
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

/**
 * Updates the standard yearly plan price and/or default file storage cap
 * inside a transaction with FOR UPDATE locking, recording one history row per changed field.
 */
export async function updatePlan({
  priceYearly,
  fileStorageCapBytes,
  changedBy = null,
  expectedUpdatedAt,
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
        updatedAt: subscriptionPlans.updatedAt,
      })
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.code, STANDARD_PLAN_CODE))
      .for('update')

    if (!current) {
      throw new Error(`Subscription plan "${STANDARD_PLAN_CODE}" is not configured`)
    }

    if (expectedUpdatedAt !== undefined) {
      const expectedMs =
        expectedUpdatedAt instanceof Date
          ? expectedUpdatedAt.getTime()
          : new Date(expectedUpdatedAt).getTime()
      if (!Number.isFinite(expectedMs) || current.updatedAt.getTime() !== expectedMs) {
        throw new PlanChangedError('The plan was changed by someone else; reload')
      }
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
        updatedBy: changedBy,
        updatedAt: now,
      })
      .where(eq(subscriptionPlans.id, current.id))
      .returning({
        id: subscriptionPlans.id,
        priceYearly: subscriptionPlans.priceYearly,
        currency: subscriptionPlans.currency,
        fileStorageCapBytes: subscriptionPlans.fileStorageCapBytes,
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
