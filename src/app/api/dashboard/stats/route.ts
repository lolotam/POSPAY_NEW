import { NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { appointments, workOrders, insuranceEstimates, warehouseStock, items, warehouses } from '@/lib/db/schema'
import { eq, and, or, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hasPermission } from '@/lib/auth/roles'
import { isServiceCapableBusinessType } from '@/lib/business-type'
import { branchFilter, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { BranchScopeError } from '@/lib/branches/errors'

export async function GET() {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const businessType = session.user.businessType || 'retail'
    const today = new Date().toISOString().split('T')[0]

    // The appointments belong to the module of the service center: only the
    // companies of that module own them, and only a person that manages the
    // appointments of the company may read their number. The counter is
    // computed for them alone, and the answer of the counter is left out for
    // the others, so the counter of the module is never disclosed to a
    // company or to a person that does not own it.
    const customRoleId = (session.user as Record<string, unknown>)?.customRoleId as string | undefined
    const mayReadAppointments =
      isServiceCapableBusinessType(businessType) &&
      hasPermission(session.user.role, 'manageAppointments', session.user.tenantId, customRoleId)

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: the counters of the dashboard are the counters of the
      // branches of the person. The scope is read here, inside the
      // transaction that loaded it.
      const scope = scopeOf(session)

      // Today's appointments count (RLS scopes to tenant). The counter is
      // read only for the companies of the service center and for the persons
      // that manage the appointments.
      let todayAppointments: number | null = null
      if (mayReadAppointments) {
        const [todayAppointmentsResult] = await db
          .select({ count: sql<number>`COUNT(*)` })
          .from(appointments)
          .where(and(
            eq(appointments.scheduledDate, today),
            or(
              eq(appointments.status, 'scheduled'),
              eq(appointments.status, 'confirmed'),
              eq(appointments.status, 'arrived')
            ),
            branchFilter(scope, appointments.branchId),
          ))
        todayAppointments = Number(todayAppointmentsResult?.count || 0)
      }

      // Draft work orders count (RLS scopes to tenant)
      const [draftWorkOrdersResult] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(workOrders)
        .where(and(
          eq(workOrders.status, 'draft'),
          branchFilter(scope, workOrders.branchId),
        ))

      // Pending work orders count - in_progress or confirmed (RLS scopes to tenant)
      const [pendingWorkOrdersResult] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(workOrders)
        .where(and(
          or(
            eq(workOrders.status, 'in_progress'),
            eq(workOrders.status, 'confirmed')
          ),
          branchFilter(scope, workOrders.branchId),
        ))

      // Pending estimates count - submitted or under_review (RLS scopes to tenant)
      //
      // An estimate reaches its branch through its stock location, so the
      // branch of the stock location is the filter. The join is a left join,
      // so a company-wide person keeps every estimate; the helper turns it
      // into an inner join for a scoped person (B1a).
      const [pendingEstimatesResult] = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(insuranceEstimates)
        .leftJoin(warehouses, eq(warehouses.id, insuranceEstimates.warehouseId))
        .where(and(
          or(
            eq(insuranceEstimates.status, 'submitted'),
            eq(insuranceEstimates.status, 'under_review')
          ),
          warehouseBranchFilter(scope, warehouses.branchId),
        ))

      // Low stock items count (RLS scopes to tenant)
      let lowStockCount = 0
      try {
        const [result] = await db
          .select({ count: sql<number>`COUNT(DISTINCT ${warehouseStock.itemId})` })
          .from(warehouseStock)
          .innerJoin(items, eq(items.id, warehouseStock.itemId))
          .leftJoin(warehouses, eq(warehouses.id, warehouseStock.warehouseId))
          .where(and(
            eq(items.isActive, true),
            eq(items.trackStock, true),
            sql`CAST(${warehouseStock.currentStock} AS DECIMAL) <= CAST(${warehouseStock.minStock} AS DECIMAL)`,
            // The stock of a location of another branch is not counted.
            warehouseBranchFilter(scope, warehouses.branchId),
          ))
        if (result) lowStockCount = Number(result.count)
      } catch (error) {
        // A refusal of the branch scope is never swallowed (B14).
        if (error instanceof BranchScopeError) throw error
        // warehouse_stock table may not exist yet
      }

      return NextResponse.json({
        stats: {
          // The counter of the appointments is only there for the companies
          // and the persons that own the module.
          ...(todayAppointments === null ? {} : { todayAppointments }),
          draftWorkOrders: Number(draftWorkOrdersResult?.count || 0),
          pendingWorkOrders: Number(pendingWorkOrdersResult?.count || 0),
          pendingEstimates: Number(pendingEstimatesResult?.count || 0),
          lowStockItems: lowStockCount,
        },
        businessType,
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/dashboard/stats', error)
    return NextResponse.json({ error: 'Failed to fetch stats' }, { status: 500 })
  }
}
