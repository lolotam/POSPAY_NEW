import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { warehouses, sales } from '@/lib/db/schema'
import { branchFilter, warehouseBranchFilter, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { sql } from 'drizzle-orm'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { salesPeriod } from '@/lib/reports/sales-period'
import { dateStringSchema } from '@/lib/validation/schemas/common'
import { moneyNumber } from '@/lib/utils/money-values'

const dateRangeSchema = z.object({
  fromDate: dateStringSchema,
  toDate: dateStringSchema,
})

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'dealership') {
      return NextResponse.json({ error: 'This report is only available for dealership businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDateParam = searchParams.get('fromDate')
    const toDateParam = searchParams.get('toDate')

    if (!fromDateParam || !toDateParam) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }
    const dates = dateRangeSchema.safeParse({ fromDate: fromDateParam, toDate: toDateParam })
    if (!dates.success) {
      return NextResponse.json(
        {
          error: 'fromDate and toDate must be real calendar dates in YYYY-MM-DD format',
          details: dates.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 }
      )
    }
    const { fromDate, toDate } = dates.data

    return await withTenant(session, async (db) => {
      // The scope of the person decides the branches of the report
      // (station 1.9b, B2).
      const scope = scopeOf(session)
      const { currency, timezone: timeZone } = await getTenantPresentationSettings(db, session.user.tenantId)
      const { start, endExclusive } = salesPeriod({ fromDate, toDate, timeZone })

      // The stock location of the vehicle carries its branch, so the scope of
      // the person is the filter of the rows (station 1.9b, B2 and B1a).
      // The condition is always true for a company-wide person, so their
      // answer stays the same.
      const warehouseScope = warehouseBranchFilter(scope, warehouses.branchId) ?? sql`true`
      // The sale carries the branch it was made at, so the scope of the
      // person is the filter of the sales of the funnel too.
      const salesScope = branchFilter(scope, sales.branchId) ?? sql`true`

      // Count total vehicle inventory items added in the period (new leads/listings)
      const inventoryResult = await db.execute(sql`
        SELECT COUNT(*) AS count
        FROM vehicle_inventory
        LEFT JOIN warehouses ON warehouses.id = vehicle_inventory.warehouse_id AND warehouses.tenant_id = vehicle_inventory.tenant_id
        WHERE vehicle_inventory.tenant_id = ${session.user.tenantId}
          AND vehicle_inventory.created_at >= ${start.toISOString()}::timestamp
          AND vehicle_inventory.created_at < ${endExclusive.toISOString()}::timestamp
          AND ${warehouseScope}
      `)
      const totalInventoryAdded = Number((inventoryResult.rows || [])[0]?.count) || 0

      // Count test drives in the period by status
      const testDriveResult = await db.execute(sql`
        SELECT
          test_drives.status,
          COUNT(*) AS count
        FROM test_drives
        JOIN vehicle_inventory ON vehicle_inventory.id = test_drives.vehicle_inventory_id AND vehicle_inventory.tenant_id = test_drives.tenant_id
        LEFT JOIN warehouses ON warehouses.id = vehicle_inventory.warehouse_id AND warehouses.tenant_id = vehicle_inventory.tenant_id
        WHERE test_drives.tenant_id = ${session.user.tenantId}
          AND test_drives.created_at >= ${start.toISOString()}::timestamp
          AND test_drives.created_at < ${endExclusive.toISOString()}::timestamp
          AND ${warehouseScope}
        GROUP BY test_drives.status
      `)
      const testDrivesByStatus: Record<string, number> = {}
      let totalTestDrives = 0
      for (const row of (testDriveResult.rows || [])) {
        const r = row as Record<string, unknown>
        testDrivesByStatus[r.status as string] = Number(r.count) || 0
        totalTestDrives += Number(r.count) || 0
      }

      // Count vehicle sales in the period (vehicleSaleDetails linked to completed sales)
      const salesResult = await db.execute(sql`
        SELECT
          COUNT(*) AS count,
          COALESCE(SUM(CAST(sales.total AS numeric)), 0) AS "totalValue"
        FROM vehicle_sale_details vsd
        JOIN sales ON sales.id = vsd.sale_id AND vsd.tenant_id = sales.tenant_id
        WHERE sales.tenant_id = ${session.user.tenantId}
          AND sales.created_at >= ${start.toISOString()}::timestamp
          AND sales.created_at < ${endExclusive.toISOString()}::timestamp
          AND sales.status != 'void'
          AND sales.is_return = false
          AND ${salesScope}
      `)
      const totalSales = Number((salesResult.rows || [])[0]?.count) || 0
      // Money: the value of the sold vehicles, at the tenant's currency decimals.
      const totalSalesValue = moneyNumber(Number((salesResult.rows || [])[0]?.totalValue) || 0, currency)

      // Count vehicles currently available (pipeline)
      const availableResult = await db.execute(sql`
        SELECT
          vehicle_inventory.status,
          COUNT(*) AS count
        FROM vehicle_inventory
        LEFT JOIN warehouses ON warehouses.id = vehicle_inventory.warehouse_id AND warehouses.tenant_id = vehicle_inventory.tenant_id
        WHERE vehicle_inventory.tenant_id = ${session.user.tenantId}
          AND vehicle_inventory.is_active = true
          AND ${warehouseScope}
        GROUP BY vehicle_inventory.status
      `)
      const inventoryByStatus: Record<string, number> = {}
      for (const row of (availableResult.rows || [])) {
        const r = row as Record<string, unknown>
        inventoryByStatus[r.status as string] = Number(r.count) || 0
      }

      // Build funnel stages
      const funnel = [
        { stage: 'Vehicles Listed', count: totalInventoryAdded, value: null as number | null },
        { stage: 'Test Drives', count: totalTestDrives, value: null as number | null },
        { stage: 'Completed Sales', count: totalSales, value: totalSalesValue },
      ]

      // Conversion rates. Percentages, not money: they keep one decimal and are never
      // rounded at the currency's decimals.
      const testDriveRate = totalInventoryAdded > 0
        ? ((totalTestDrives / totalInventoryAdded) * 100)
        : 0
      const closeRate = totalTestDrives > 0
        ? ((totalSales / totalTestDrives) * 100)
        : 0
      const overallConversion = totalInventoryAdded > 0
        ? ((totalSales / totalInventoryAdded) * 100)
        : 0

      return NextResponse.json({
        summary: {
          totalInventoryAdded,
          totalTestDrives,
          totalSales,
          totalSalesValue,
          testDriveConversionRate: Math.round(testDriveRate * 10) / 10,
          closeRate: Math.round(closeRate * 10) / 10,
          overallConversionRate: Math.round(overallConversion * 10) / 10,
        },
        funnel,
        testDrivesByStatus,
        inventoryByStatus,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/sales-pipeline', error)
    return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 })
  }
}
