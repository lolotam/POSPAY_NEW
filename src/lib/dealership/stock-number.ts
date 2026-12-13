import { and, eq, ne, sql } from 'drizzle-orm'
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
