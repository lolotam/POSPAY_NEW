import {lateSales} from '@/lib/pos/offline/late-report'
import {restaurantVoidSummary} from '@/lib/pos/restaurant-void-summary'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { posClosingEntries, posClosingReconciliation, restaurantOrders, sales } from '@/lib/db/schema'
import { and, eq, gt, gte, inArray, lt, lte, ne } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateSearchParams } from '@/lib/validation/helpers'
import { posDailySummarySchema } from '@/lib/validation/schemas/pos'
import { addMoney, compareMoney, subMoney, sumMoney } from '@/lib/money'
import { includedDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readBranchTimeZone } from '@/lib/branches/read-timezone'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { resolveTimeZone } from '@/i18n/formatting'
import { zonedDayBounds } from '@/lib/time/zoned-day-bounds'

// GET daily summary - aggregate all shifts for a given date
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'managePOS')
    if (permError) return permError

    const parsed = validateSearchParams(request, posDailySummarySchema)
    if (!parsed.success) return parsed.response
    const dateStr = parsed.data.date
    // The branch filter of the shift report (station 1.8). An absent value
    // and "all" mean every branch.
    const branchParam =
      parsed.data.branchId === 'all' || parsed.data.branchId === ''
        ? null
        : parsed.data.branchId

    return await withTenant(session, async (db) => {
      // Station 1.9b (B4): the branch filter of the summary is the scope of
      // the person. The scope is a required argument, never an optional one.
      const branch = await resolveBranchFilter(
        db,
        session.user.tenantId,
        branchParam,
        scopeOf(session)
      )
      if (!branch.ok) {
        return NextResponse.json(
          { error: branch.error, ...(branch.reason ? { reason: branch.reason } : {}) },
          { status: branch.status ?? 400 }
        )
      }
      // Station 2.7d (T116): the zone of the branch the request was authorized
      // for. It is read once, with an explicit tenant predicate and the id of
      // the branch the resolver accepted, and it travels with the answer as
      // optional metadata. The answer itself never changes.
      //
      // An absent or aggregate selection reads no branch at all, and a zone
      // the runtime does not know is no zone: the page falls back to the zone
      // of the tenant (PM5).
      const branchTimeZone = branch.branchId
        ? await readBranchTimeZone(db, session.user.tenantId, branch.branchId)
        : null

      const currency = await getTenantCurrency(db, session.user.tenantId)
      // The day of the summary is the day of the tenant, not of the server
      // (station 2.7): the page picks its day in the tenant zone too.
      const settings = await getTenantPresentationSettings(db, session.user.tenantId)
      const { start: dayStart, end: dayEnd } = zonedDayBounds(
        dateStr,
        dateStr,
        resolveTimeZone({ tenantTimeZone: settings.timezone }),
      )
      // Include the whole final millisecond of this day at PostgreSQL precision.
      const nextDayStart = new Date(dayEnd.getTime() + 1)
      // Get all closing entries for the date
      const closingEntries = await db.query.posClosingEntries.findMany({
        where: and(
          // The tenant is explicit on every query (WSR-012): the rows of
          // another company never come out of this route.
          eq(posClosingEntries.tenantId, session.user.tenantId),
          gte(posClosingEntries.closingTime, dayStart),
          lt(posClosingEntries.closingTime, nextDayStart),
          // The branch the shift was closed at (station 1.8). The filter
          // is the scope of the person: a scoped person sees the summary of
          // their own branches only.
          branch.branchIds ? inArray(posClosingEntries.branchId, branch.branchIds) : undefined,
        ),
        with: {
          posProfile: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: posClosingEntries.openingTime,
      })

      // The reconciliation rows are read on their own.
      //
      // A relation of a relational query travels through a JSON aggregate, and a JSON
      // number cannot hold a `numeric(16,3)` amount of thirteen whole digits and
      // three decimals: 9999999999999.999 would come back as 9999999999999.998, a
      // fil less. The rows are read straight from the table, where the amount keeps
      // every digit.
      const reconciliationRows = closingEntries.length > 0
        ? await db
            .select()
            .from(posClosingReconciliation)
            .where(
              and(
                eq(posClosingReconciliation.tenantId, session.user.tenantId),
                inArray(
                  posClosingReconciliation.closingEntryId,
                  closingEntries.map((entry) => entry.id),
                ),
              ),
            )
        : []

      const reconciliationByEntry = new Map<
        string,
        Array<typeof posClosingReconciliation.$inferSelect>
      >()
      for (const row of reconciliationRows) {
        const rows = reconciliationByEntry.get(row.closingEntryId) ?? []
        rows.push(row)
        reconciliationByEntry.set(row.closingEntryId, rows)
      }

      // Every amount stays decimal text from the database to the response.
      //
      // The aggregation is exact: the shifts and the payment methods are added at the
      // currency's decimals, so no fil is lost and a wide amount is never turned into
      // a float that the money module would refuse.
      let totalSales = '0'
      let totalReturns = '0'
      let netSales = '0'
      let totalTransactions = 0

      // Payment method breakdown
      const paymentMethodTotals: Record<string, {
        openingAmount: string
        expectedAmount: string
        actualAmount: string
        variance: string
      }> = {}

      const shifts = closingEntries.map(entry => {
        totalSales = addMoney(totalSales, entry.totalSales, currency)
        totalReturns = addMoney(totalReturns, entry.totalReturns, currency)
        netSales = addMoney(netSales, entry.netSales, currency)
        totalTransactions += entry.totalTransactions

        // Aggregate reconciliation per payment method
        const shiftReconciliation = (reconciliationByEntry.get(entry.id) ?? []).map((rec) => {
          const variance = subMoney(rec.actualAmount, rec.expectedAmount, currency)

          const totals = paymentMethodTotals[rec.paymentMethod] ?? {
            openingAmount: '0',
            expectedAmount: '0',
            actualAmount: '0',
            variance: '0',
          }

          paymentMethodTotals[rec.paymentMethod] = {
            openingAmount: addMoney(totals.openingAmount, rec.openingAmount, currency),
            expectedAmount: addMoney(totals.expectedAmount, rec.expectedAmount, currency),
            actualAmount: addMoney(totals.actualAmount, rec.actualAmount, currency),
            variance: addMoney(totals.variance, variance, currency),
          }

          return {
            paymentMethod: rec.paymentMethod,
            openingAmount: rec.openingAmount,
            expectedAmount: rec.expectedAmount,
            actualAmount: rec.actualAmount,
            variance,
          }
        })

        return {
          id: entry.id,
          entryNumber: entry.entryNumber,
          posProfile: entry.posProfile ? { id: entry.posProfile.id, name: entry.posProfile.name } : null,
          user: entry.user ? { id: entry.user.id, name: entry.user.fullName } : null,
          openingTime: entry.openingTime,
          closingTime: entry.closingTime,
          totalSales: entry.totalSales,
          totalReturns: entry.totalReturns,
          netSales: entry.netSales,
          totalTransactions: entry.totalTransactions,
          status: entry.status,
          reconciliation: shiftReconciliation,
        }
      })

      // Calculate total variance. The sum is exact: the variances are added at the
      // currency's decimals, not as floats.
      const totalVariance = sumMoney(
        Object.values(paymentMethodTotals).map((totals) => totals.variance),
        currency
      )

      const deliverySales = closingEntries.length ? await db.select({
        sale: {
          subtotal: sales.subtotal,
          discountAmount: sales.discountAmount,
          taxBreakdown: sales.taxBreakdown,
          tipAmount: sales.tipAmount,
          restaurantLoyaltyReduction: sales.restaurantLoyaltyReduction,
          total: sales.total,
          isReturn: sales.isReturn,
        },
        order: { orderType: restaurantOrders.orderType, deliveryFee: restaurantOrders.deliveryFee },
      }).from(sales).innerJoin(restaurantOrders, and(
        eq(sales.tenantId, restaurantOrders.tenantId),
        eq(sales.restaurantOrderId, restaurantOrders.id),
      )).innerJoin(posClosingEntries, and(
        eq(sales.tenantId, posClosingEntries.tenantId),
        eq(sales.branchId, posClosingEntries.branchId),
        eq(sales.posOpeningEntryId, posClosingEntries.openingEntryId),
        lte(sales.createdAt, posClosingEntries.closingTime),
      )).where(and(
        eq(sales.tenantId, session.user.tenantId),
        inArray(posClosingEntries.id, closingEntries.map(entry => entry.id)),
        ne(posClosingEntries.status, 'cancelled'),
        eq(sales.isReturn, false),
        ne(sales.status, 'void'),
        eq(restaurantOrders.orderType, 'delivery'),
        gt(restaurantOrders.deliveryFee, '0'),
      )) : []
      const deliveryFees = sumMoney(
        deliverySales.map(({ sale, order }) => includedDeliveryFee(sale, order, currency)),
        currency,
      )

      const body = {
        lateSales: await lateSales(db,session,closingEntries.map(entry=>entry.id)),
        ...await restaurantVoidSummary(db,session.user.tenantId,currency,{from:dayStart,untilExclusive:nextDayStart,branchIds:branch.branchIds}),
        date: dateStr,
        totalShifts: closingEntries.length,
        summary: {
          totalSales,
          totalReturns,
          netSales,
          totalTransactions,
          totalVariance,
          ...(compareMoney(deliveryFees, '0', currency) > 0 && { deliveryFees }),
        },
        paymentMethodBreakdown: Object.entries(paymentMethodTotals).map(([method, totals]) => ({
          paymentMethod: method,
          ...totals,
        })),
        shifts,
      }

      // The metadata is optional: a valid authorized zone travels with the
      // answer, and every other case travels without it.
      if (!branchTimeZone) return NextResponse.json(body)

      return NextResponse.json(body, {
        headers: { 'X-PosPay-Branch-Timezone': branchTimeZone },
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-daily-summary', error)
    return NextResponse.json({ error: 'Failed to fetch daily summary' }, { status: 500 })
  }
}
