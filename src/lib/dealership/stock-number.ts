import { and, eq, ne, sql } from 'drizzle-orm'
import { nextCounterNumber } from '@/lib/db/document-number'
import { vehicleInventory } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

export async function lockVehicleStockNumbers(db: Pick<TenantDb, 'execute'>, tenantId: string) {
  // Serialize explicit and generated assignments until the inventory write commits.
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('vehicle_stock_assignment_' || ${tenantId}::text))`)
}

export async function stockNumberExists(
  db: Pick<TenantDb, 'select'>,
  tenantId: string,
  stockNo: string,
  excludeId?: string,
): Promise<boolean> {
  // The inventory RLS policy is tenant-wide. A warehouse filter would hide other branches.
  const [existing] = await db
    .select({ id: vehicleInventory.id })
    .from(vehicleInventory)
    .where(and(
      eq(vehicleInventory.tenantId, tenantId),
      eq(vehicleInventory.stockNo, stockNo),
      excludeId ? ne(vehicleInventory.id, excludeId) : undefined,
    ))
    .limit(1)
  return Boolean(existing)
}

export async function allocateVehicleStockNumber(
  db: Pick<TenantDb, 'execute' | 'select'>,
  tenantId: string,
): Promise<string | null> {
  // The caller holds the tenant's stock assignment lock through the inventory write.
  for (let attempt = 0; attempt < 5; attempt++) {
    const counterNext = await nextCounterNumber(db, tenantId, 'STK')
    const [{ inventoryNext }] = await db
      .select({
        inventoryNext: sql<string>`(coalesce(max(substring(${vehicleInventory.stockNo} from 5)::numeric), 0) + 1)::text`,
      })
      .from(vehicleInventory)
      .where(and(
        eq(vehicleInventory.tenantId, tenantId),
        sql`${vehicleInventory.stockNo} ~ '^STK-[0-9]+$'`,
      ))

    const candidate = BigInt(inventoryNext) > BigInt(counterNext.slice(4))
      ? `STK-${inventoryNext.padStart(6, '0')}`
      : counterNext
    if (!(await stockNumberExists(db, tenantId, candidate))) return candidate
  }
  return null
}
