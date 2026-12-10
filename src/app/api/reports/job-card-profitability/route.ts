import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { workOrders, workOrderParts, workOrderServices, customers, vehicles } from '@/lib/db/schema'
import { eq, and, sql, gte, lte } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { addMoney, subMoney } from '@/lib/money'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewReports')
    if (permError) return permError

    if (session.user.businessType !== 'auto_service' && session.user.businessType !== 'dealership') {
      return NextResponse.json({ error: 'This report is only available for service-capable businesses' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const fromDate = searchParams.get('fromDate')
    const toDate = searchParams.get('toDate')

    if (!fromDate || !toDate) {
      return NextResponse.json({ error: 'fromDate and toDate are required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {

      // The scope of the person decides the branches of the report

      // (station 1.9b, B2).

      const scope = scopeOf(session)
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Get work orders with aggregated parts cost and services revenue
      const woData = await db.select({
        id: workOrders.id,
        orderNo: workOrders.orderNo,
        customerName: sql<string>`COALESCE(${workOrders.customerName}, ${customers.name}, 'Walk-in')`,
        vehicleDescription: sql<string>`COALESCE(${workOrders.vehicleDescription}, CONCAT(${vehicles.year}, ' ', ${vehicles.make}, ' ', ${vehicles.model}), '')`,
        vehiclePlate: sql<string>`COALESCE(${workOrders.vehiclePlate}, ${vehicles.licensePlate}, '')`,
        status: workOrders.status,
        total: workOrders.total,
        createdAt: workOrders.createdAt,
      })
        .from(workOrders)
        .leftJoin(customers, eq(workOrders.customerId, customers.id))
        .leftJoin(vehicles, eq(workOrders.vehicleId, vehicles.id))
        .where(and(
          eq(workOrders.tenantId, session.user.tenantId),
          gte(workOrders.createdAt, new Date(fromDate)),
          lte(workOrders.createdAt, new Date(toDate + 'T23:59:59')),
          sql`${workOrders.status} NOT IN ('draft', 'cancelled')`,
          // The work order carries the branch it was made at, so the scope
          // of the person is the filter of the rows (station 1.9b, B2).
          branchFilter(scope, workOrders.branchId),
        ))
        .orderBy(sql`${workOrders.createdAt} DESC`)

      // Get parts cost per work order
      const partsCosts = await db.select({
        workOrderId: workOrderParts.workOrderId,
        totalPartsCost: sql<string>`COALESCE(SUM(CAST(${workOrderParts.total} AS numeric)), 0)`,
      })
        .from(workOrderParts)
        .innerJoin(workOrders, eq(workOrderParts.workOrderId, workOrders.id))
        .where(and(
          eq(workOrderParts.tenantId, session.user.tenantId),
          gte(workOrders.createdAt, new Date(fromDate)),
          lte(workOrders.createdAt, new Date(toDate + 'T23:59:59')),
          sql`${workOrders.status} NOT IN ('draft', 'cancelled')`,
          // The work order carries the branch it was made at, so the scope
          // of the person is the filter of the rows (station 1.9b, B2).
          branchFilter(scope, workOrders.branchId),
        ))
        .groupBy(workOrderParts.workOrderId)

      // Get services revenue per work order
      const serviceRevenues = await db.select({
        workOrderId: workOrderServices.workOrderId,
        totalServiceRevenue: sql<string>`COALESCE(SUM(CAST(${workOrderServices.amount} AS numeric)), 0)`,
      })
        .from(workOrderServices)
        .innerJoin(workOrders, eq(workOrderServices.workOrderId, workOrders.id))
        .where(and(
          eq(workOrderServices.tenantId, session.user.tenantId),
          gte(workOrders.createdAt, new Date(fromDate)),
          lte(workOrders.createdAt, new Date(toDate + 'T23:59:59')),
          sql`${workOrders.status} NOT IN ('draft', 'cancelled')`,
          // The work order carries the branch it was made at, so the scope
          // of the person is the filter of the rows (station 1.9b, B2).
          branchFilter(scope, workOrders.branchId),
        ))
        .groupBy(workOrderServices.workOrderId)

      // Build lookup maps. The amounts are money, kept as decimal text so the sums
      // below stay exact.
      const partsMap = new Map<string, string>()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of partsCosts as any[]) {
        partsMap.set(row.workOrderId, moneyText(row.totalPartsCost, currency))
      }

      const servicesMap = new Map<string, string>()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of serviceRevenues as any[]) {
        servicesMap.set(row.workOrderId, moneyText(row.totalServiceRevenue, currency))
      }

      let totalRevenue = '0'
      let totalCost = '0'

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data = woData.map((wo: any) => {
        const totalBilled = moneyText(wo.total, currency)
        const partsCost = partsMap.get(wo.id) ?? '0'
        const laborRevenue = servicesMap.get(wo.id) ?? '0'
        const profit = subMoney(totalBilled, partsCost, currency)
        const totalBilledNumber = moneyNumber(totalBilled, currency)
        const profitNumber = moneyNumber(profit, currency)
        // A percentage, not money: it keeps two decimals and is never rounded at the
        // currency's decimals.
        const margin = totalBilledNumber > 0 ? (profitNumber / totalBilledNumber) * 100 : 0

        totalRevenue = addMoney(totalRevenue, totalBilled, currency)
        totalCost = addMoney(totalCost, partsCost, currency)

        const vehicleInfo = [wo.vehicleDescription, wo.vehiclePlate].filter(Boolean).join(' - ')

        return {
          id: wo.id,
          workOrderNo: wo.orderNo,
          customerName: wo.customerName,
          vehicleInfo: vehicleInfo || '-',
          status: wo.status,
          partsCost: moneyNumber(partsCost, currency),
          laborRevenue: moneyNumber(laborRevenue, currency),
          totalBilled: totalBilledNumber,
          profit: profitNumber,
          margin: Math.round(margin * 100) / 100,
        }
      })

      const totalProfit = subMoney(totalRevenue, totalCost, currency)
      const totalRevenueNumber = moneyNumber(totalRevenue, currency)
      const totalProfitNumber = moneyNumber(totalProfit, currency)
      // A percentage, not money.
      const avgMargin = totalRevenueNumber > 0 ? (totalProfitNumber / totalRevenueNumber) * 100 : 0

      return NextResponse.json({
        summary: {
          totalRevenue: totalRevenueNumber,
          totalCost: moneyNumber(totalCost, currency),
          totalProfit: totalProfitNumber,
          avgMargin: Math.round(avgMargin * 100) / 100,
          jobCount: data.length,
        },
        data,
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/reports/job-card-profitability', error)
    return NextResponse.json({ error: 'Failed to generate job card profitability report' }, { status: 500 })
  }
}
