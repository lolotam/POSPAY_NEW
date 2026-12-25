import { and, eq, sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'
import { kitchenOrders, restaurantCustomerDisplayReadiness } from '@/lib/db/schema'
import { loadSingleOrderEvidence } from './evidence'
import { evaluateOrderReadiness } from './projection'

// Capture the pre-mutation baseline for a legacy pre-021 order while the caller
// already holds the parent restaurant order lock. Post-021 orders return after
// the readiness primary-key lookup with 0 writes, and unsent drafts without any
// kitchen batch create no row (same rule as syncOrderReadiness).
export async function ensureLegacyOrderReadiness(
  db: TenantDb, tenantId: string, branchId: string, orderId: string,
): Promise<void> {
  const [existing] = await db.select({
    orderId: restaurantCustomerDisplayReadiness.orderId,
  }).from(restaurantCustomerDisplayReadiness).where(and(
    eq(restaurantCustomerDisplayReadiness.tenantId, tenantId),
    eq(restaurantCustomerDisplayReadiness.branchId, branchId),
    eq(restaurantCustomerDisplayReadiness.orderId, orderId),
  )).for('update')
  if (existing) return

  const [batch] = await db.select({ id: kitchenOrders.id }).from(kitchenOrders).where(and(
    eq(kitchenOrders.tenantId, tenantId),
    eq(kitchenOrders.restaurantOrderId, orderId),
  )).limit(1)
  if (!batch) return

  await writeOrderReadiness(db, tenantId, branchId, orderId, true)
}

// Maintain the order's readiness transition evidence inside the writer's transaction.
// The caller already holds the parent restaurant order lock (plan §12), so this helper never
// imports the raw database pool and takes no additional lock order beyond the readiness row.
export async function syncOrderReadiness(
  db: TenantDb, tenantId: string, branchId: string, orderId: string,
): Promise<void> {
  await writeOrderReadiness(db, tenantId, branchId, orderId, false)
}

async function writeOrderReadiness(
  db: TenantDb, tenantId: string, branchId: string, orderId: string, preserveLegacyReadySince: boolean,
): Promise<void> {
  const [existing] = await db.select().from(restaurantCustomerDisplayReadiness).where(and(
    eq(restaurantCustomerDisplayReadiness.tenantId, tenantId),
    eq(restaurantCustomerDisplayReadiness.branchId, branchId),
    eq(restaurantCustomerDisplayReadiness.orderId, orderId),
  )).for('update')

  const loaded = await loadSingleOrderEvidence(db, tenantId, branchId, orderId)
  if (!loaded) return
  // Unsent drafts without any recorded batch never create readiness rows.
  if (!existing && !loaded.hasKitchenBatches) return

  const evaluated = evaluateOrderReadiness(loaded.order)
  const isReady = evaluated.state === 'ready'

  if (!existing) {
    await db.insert(restaurantCustomerDisplayReadiness).values({
      tenantId,
      branchId,
      orderId,
      preparationRevision: 1,
      readyCycle: isReady ? 1 : 0,
      readySince: isReady
        ? (preserveLegacyReadySince && evaluated.submittedAt
            ? evaluated.submittedAt
            : sql`statement_timestamp()`)
        : null,
      evaluatedAt: sql`statement_timestamp()`,
      coverageDigest: evaluated.coverageDigest,
    })
    return
  }

  const wasReady = existing.readySince !== null
  const digestChanged = evaluated.coverageDigest !== existing.coverageDigest
  if (!digestChanged && wasReady === isReady) return

  const nextRevision = existing.preparationRevision + (digestChanged ? 1 : 0)
  const enteringReady = !wasReady && isReady
  const nextCycle = existing.readyCycle + (enteringReady ? 1 : 0)
  await db.update(restaurantCustomerDisplayReadiness).set({
    preparationRevision: nextRevision,
    readyCycle: nextCycle,
    coverageDigest: evaluated.coverageDigest,
    // When Ready remains Ready, omit readySince so Postgres keeps the stored microsecond
    // timestamp instead of a millisecond-truncated JavaScript Date (cd_readiness_guard).
    ...(!isReady
      ? { readySince: null }
      : enteringReady ? { readySince: sql`statement_timestamp()` } : {}),
  }).where(and(
    eq(restaurantCustomerDisplayReadiness.tenantId, tenantId),
    eq(restaurantCustomerDisplayReadiness.branchId, branchId),
    eq(restaurantCustomerDisplayReadiness.orderId, orderId),
  ))
}
