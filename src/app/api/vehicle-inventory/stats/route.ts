import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleInventory, warehouses } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'

// GET vehicle inventory stats (counts by status)
export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageVehicles')
    if (permError) return permError

    return await withTenant(session, async (db) => {
      // Get counts grouped by status in a single query.
      // Station 1.9b, disposition W (B1a): the counts come from the filtered
      // query, so a scoped person counts the vehicles of their own branches
      // only (B10). A vehicle without a stock location belongs to no branch
      // and is counted for a company-wide person only.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      const statusCounts = await db
        .select({
          status: vehicleInventory.status,
          count: sql<number>`count(*)::int`,
        })
        .from(vehicleInventory)
        .leftJoin(warehouses, eq(vehicleInventory.warehouseId, warehouses.id))
        .where(and(eq(vehicleInventory.isActive, true), scoped))
        .groupBy(vehicleInventory.status)

      // Build result from grouped counts
      let total = 0
      let available = 0
      let reserved = 0
      let sold = 0

      for (const row of statusCounts) {
        const count = row.count
        total += count
        switch (row.status) {
          case 'available': available = count; break
          case 'reserved': reserved = count; break
          case 'sold': sold = count; break
        }
      }

      return NextResponse.json({ total, available, reserved, sold })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-inventory/stats', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle stats' }, { status: 500 })
  }
}
