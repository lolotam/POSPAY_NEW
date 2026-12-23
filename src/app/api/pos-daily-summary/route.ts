import {lateSales} from '@/lib/pos/offline/late-report'
import {restaurantVoidSummary} from '@/lib/pos/restaurant-void-summary'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { resolveBranchFilter } from '@/lib/branches'
import { branches, gatewayTransactions, posClosingEntries, posClosingReconciliation, sales, serviceDepositEvents, serviceDeposits,
  serviceDepositRefunds } from '@/lib/db/schema'
import { and, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql, sum } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { branchFilter, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { validateSearchParams } from '@/lib/validation/helpers'
import { posDailySummarySchema } from '@/lib/validation/schemas/pos'
import { addMoney, subMoney, sumMoney } from '@/lib/money'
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
      const tenantId = session.user.tenantId
      // A tenant with no deposit row has no deposit events, refunds or deposit
      // gateway transactions (the schema foreign keys), so branch-name/window
      // resolution and every deposit query are skipped.
      const [hasDepositRow] = await db
        .select({ id: serviceDeposits.id })
        .from(serviceDeposits)
        .where(eq(serviceDeposits.tenantId, tenantId))
        .limit(1)
      let branchNames = new Map<string, string>()
      let depositReceipts: Array<{ method: string | null; currency: string; amount: string | null }> = []
      let depositRefunds: Array<{ method: string | null; currency: string; amount: string | null }> = []
      let depositProviderReceipts: Array<{ branchId: string; branch: string | null; provider: string; currency: string; amount: string }> = []
      let depositNetByMethod: Array<{ method: string | null; currency: string; amount: string }> = []
      let depositNetTotals: Array<{ currency: string; amount: string }> = []
      let depositProviderReviews: Array<{ branchId: string | null; provider: string; count: number }> = []
      let depositProviderPending: Array<{ branchId: string | null; provider: string; count: number }> = []
      let depositProviderItems: Array<{ kind: 'pending' | 'review'; branchId: string | null; branch: string | null; provider: string; reference: string | null; occurredAt: string; amount: string; currency: string }> = []
      let depositProviderItemMeta = {
        pending: { count: 0, truncated: false },
        review: { count: 0, truncated: false },
      }
      let depositMovements: Array<{ id: string; kind: string; method: string | null; amount: string; currency: string; occurredAt: Date; reference: string | null; collectedBy: string | null; earnedBy: string | null }> = []
      let depositRefundsDue: Array<{ branchId: string; currency: string; amount: string | null }> = []
      if (hasDepositRow) {
        let windows: Array<{ branchId: string; start: Date; cutoff: Date }>
        if (branch.branchId) {
          branchNames = new Map(
            (await db.select({ id: branches.id, name: branches.name }).from(branches)
              .where(and(eq(branches.tenantId, tenantId), branchFilter(scopeOf(session), branches.id))))
              .map((row): [string, string] => [row.id, row.name])
          )
          const zone = resolveTimeZone({ branchTimeZone, tenantTimeZone: settings.timezone })
          const bounds = zonedDayBounds(dateStr, dateStr, zone)
          windows = [{ branchId: branch.branchId, start: bounds.start, cutoff: new Date(bounds.end.getTime() + 1) }]
        } else {
          const scopedBranches = await db
            .select({ id: branches.id, name: branches.name, timezone: branches.timezone })
            .from(branches)
            .where(and(eq(branches.tenantId, tenantId), branchFilter(scopeOf(session), branches.id)))
          branchNames = new Map(scopedBranches.map((row): [string, string] => [row.id, row.name]))
          const allowedBranchIds = branch.branchIds
          const authorizedBranches = allowedBranchIds
            ? scopedBranches.filter(row => allowedBranchIds.includes(row.id))
            : scopedBranches
          windows = authorizedBranches.map(b => {
            const zone = resolveTimeZone({ branchTimeZone: b.timezone, tenantTimeZone: settings.timezone })
            const bounds = zonedDayBounds(dateStr, dateStr, zone)
            return { branchId: b.id, start: bounds.start, cutoff: new Date(bounds.end.getTime() + 1) }
          })
        }
        const depositEventWindow = windows.length
          ? (or(...windows.map(w => and(
              eq(serviceDepositEvents.branchId, w.branchId),
              gte(serviceDepositEvents.occurredAt, w.start),
              lt(serviceDepositEvents.occurredAt, w.cutoff),
            ))) ?? sql`false`)
          : sql`false`
        depositReceipts = await db.select({
          method: serviceDepositEvents.method, currency: serviceDepositEvents.currency,
          amount: sum(serviceDepositEvents.amount),
        }).from(serviceDepositEvents).where(and(
          eq(serviceDepositEvents.tenantId, tenantId),
          inArray(serviceDepositEvents.kind, ['collect', 'adjust_in']),
          depositEventWindow,
        )).groupBy(serviceDepositEvents.method, serviceDepositEvents.currency)
        depositRefunds = await db.select({
          method: serviceDepositEvents.method, currency: serviceDepositEvents.currency,
          amount: sum(serviceDepositEvents.amount),
        }).from(serviceDepositEvents).where(and(
          eq(serviceDepositEvents.tenantId, tenantId), eq(serviceDepositEvents.kind, 'refund'),
          depositEventWindow,
        )).groupBy(serviceDepositEvents.method, serviceDepositEvents.currency)
        depositProviderReceipts = (await db.select({
          branchId: serviceDepositEvents.branchId, provider: gatewayTransactions.provider,
          currency: serviceDepositEvents.currency, amount: sum(serviceDepositEvents.amount),
        }).from(serviceDepositEvents).innerJoin(gatewayTransactions, and(
          eq(gatewayTransactions.tenantId, tenantId),
          eq(gatewayTransactions.id, serviceDepositEvents.gatewayTransactionId),
          sql`${gatewayTransactions.depositId} IS NOT NULL`,
        )).where(and(
          eq(serviceDepositEvents.tenantId, tenantId),
          inArray(serviceDepositEvents.kind, ['collect', 'adjust_in']),
          eq(serviceDepositEvents.method, 'online'),
          depositEventWindow,
        )).groupBy(serviceDepositEvents.branchId, gatewayTransactions.provider, serviceDepositEvents.currency))
          .map(row => ({
            branchId: row.branchId,
            branch: branchNames.get(row.branchId) ?? null,
            provider: row.provider,
            currency: row.currency,
            amount: row.amount ?? '0.000',
          }))
        const depositNetAmount = sql<string>`SUM(CASE WHEN ${serviceDepositEvents.kind} IN ('collect', 'adjust_in') THEN ${serviceDepositEvents.amount} WHEN ${serviceDepositEvents.kind} = 'refund' THEN -${serviceDepositEvents.amount} ELSE 0 END)::text`
        depositNetByMethod = await db.select({
          method: serviceDepositEvents.method, currency: serviceDepositEvents.currency, amount: depositNetAmount,
        }).from(serviceDepositEvents).where(and(
          eq(serviceDepositEvents.tenantId, tenantId),
          inArray(serviceDepositEvents.kind, ['collect', 'adjust_in', 'refund']),
          depositEventWindow,
        )).groupBy(serviceDepositEvents.method, serviceDepositEvents.currency)
        depositNetTotals = await db.select({
          currency: serviceDepositEvents.currency, amount: depositNetAmount,
        }).from(serviceDepositEvents).where(and(
          eq(serviceDepositEvents.tenantId, tenantId),
          inArray(serviceDepositEvents.kind, ['collect', 'adjust_in', 'refund']),
          depositEventWindow,
        )).groupBy(serviceDepositEvents.currency)
        const depositReviewWindow = windows.length
          ? (or(...windows.map(w => and(
              eq(gatewayTransactions.depositBranchId, w.branchId),
              eq(gatewayTransactions.reviewRequired, true),
              lt(gatewayTransactions.reviewFlaggedAt, w.cutoff),
            ))) ?? sql`false`)
          : sql`false`
        const depositPendingWindow = windows.length
          ? (or(...windows.map(w => and(
              eq(gatewayTransactions.depositBranchId, w.branchId),
              lt(gatewayTransactions.createdAt, w.cutoff),
              or(eq(gatewayTransactions.reviewRequired, false), isNull(gatewayTransactions.reviewFlaggedAt),
                gte(gatewayTransactions.reviewFlaggedAt, w.cutoff)),
              or(isNull(gatewayTransactions.succeededAt), gte(gatewayTransactions.succeededAt, w.cutoff)),
              or(isNull(gatewayTransactions.depositClosedAt), gte(gatewayTransactions.depositClosedAt, w.cutoff)),
              or(isNull(gatewayTransactions.depositExpiresAt), gt(gatewayTransactions.depositExpiresAt, w.cutoff)),
            ))) ?? sql`false`)
          : sql`false`
        depositProviderReviews = await db.select({
          branchId: gatewayTransactions.depositBranchId, provider: gatewayTransactions.provider,
          count: sql<number>`count(*)::int`,
        }).from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
          sql`${gatewayTransactions.depositId} IS NOT NULL`, depositReviewWindow,
        )).groupBy(gatewayTransactions.depositBranchId, gatewayTransactions.provider)
        depositProviderPending = await db.select({
          branchId: gatewayTransactions.depositBranchId, provider: gatewayTransactions.provider,
          count: sql<number>`count(*)::int`,
        }).from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
          sql`${gatewayTransactions.depositId} IS NOT NULL`, depositPendingWindow,
        )).groupBy(gatewayTransactions.depositBranchId, gatewayTransactions.provider)
        const normalizedProviderRef = sql`coalesce(
          nullif(btrim(${gatewayTransactions.providerTransactionId}), ''),
          nullif(btrim(${gatewayTransactions.orderRef}), '')
        )`
        const maskedProviderReference = sql<string | null>`CASE
          WHEN length(${normalizedProviderRef}) > 4
            THEN '••••' || right(${normalizedProviderRef}, 4)
          WHEN ${normalizedProviderRef} IS NOT NULL
            THEN '••••'
          ELSE NULL
        END`
        const pendingItemRows = await db.select({
          branchId: gatewayTransactions.depositBranchId, provider: gatewayTransactions.provider,
          reference: maskedProviderReference, occurredAt: gatewayTransactions.createdAt,
          amount: gatewayTransactions.amount, currency: gatewayTransactions.currency,
        }).from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
          sql`${gatewayTransactions.depositId} IS NOT NULL`, depositPendingWindow,
        )).orderBy(desc(gatewayTransactions.createdAt), desc(gatewayTransactions.id)).limit(100)
        const reviewItemRows = await db.select({
          branchId: gatewayTransactions.depositBranchId, provider: gatewayTransactions.provider,
          reference: maskedProviderReference, occurredAt: gatewayTransactions.reviewFlaggedAt,
          amount: gatewayTransactions.amount, currency: gatewayTransactions.currency,
        }).from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
          sql`${gatewayTransactions.depositId} IS NOT NULL`, depositReviewWindow,
        )).orderBy(desc(gatewayTransactions.reviewFlaggedAt), desc(gatewayTransactions.id)).limit(100)
        depositProviderItems = [
          ...pendingItemRows.map(row => ({
            kind: 'pending' as const,
            branchId: row.branchId,
            branch: row.branchId ? branchNames.get(row.branchId) ?? null : null,
            provider: row.provider,
            reference: row.reference,
            occurredAt: row.occurredAt.toISOString(),
            amount: row.amount,
            currency: row.currency,
          })),
          ...reviewItemRows.map(row => {
            if (!row.occurredAt) throw new Error('INVARIANT_VIOLATION: review item missing reviewFlaggedAt')
            return {
              kind: 'review' as const,
              branchId: row.branchId,
              branch: row.branchId ? branchNames.get(row.branchId) ?? null : null,
              provider: row.provider,
              reference: row.reference,
              occurredAt: row.occurredAt.toISOString(),
              amount: row.amount,
              currency: row.currency,
            }
          }),
        ]
        const pendingProviderCount = depositProviderPending.reduce((total, row) => total + row.count, 0)
        const reviewProviderCount = depositProviderReviews.reduce((total, row) => total + row.count, 0)
        depositProviderItemMeta = {
          pending: { count: pendingProviderCount, truncated: pendingProviderCount > 100 },
          review: { count: reviewProviderCount, truncated: reviewProviderCount > 100 },
        }
        const movementRows = await db.select({
          id: serviceDepositEvents.id, kind: serviceDepositEvents.kind, method: serviceDepositEvents.method,
          amount: serviceDepositEvents.amount, currency: serviceDepositEvents.currency, occurredAt: serviceDepositEvents.occurredAt,
          collectingBranchId: serviceDeposits.collectingBranchId, earnedBranchId: serviceDeposits.earnedBranchId,
          reference: sql<string | null>`CASE
            WHEN length(coalesce(${serviceDepositEvents.transferReference}, ${serviceDepositEvents.reference})) > 4
              THEN '••••' || right(coalesce(${serviceDepositEvents.transferReference}, ${serviceDepositEvents.reference}), 4)
            WHEN coalesce(${serviceDepositEvents.transferReference}, ${serviceDepositEvents.reference}) IS NOT NULL THEN '••••'
          END`,
        }).from(serviceDepositEvents).innerJoin(serviceDeposits, and(eq(serviceDeposits.tenantId, tenantId),
          eq(serviceDeposits.id, serviceDepositEvents.depositId))).where(and(
          eq(serviceDepositEvents.tenantId, tenantId), inArray(serviceDepositEvents.kind,
            ['collect', 'adjust_in', 'apply', 'unapply', 'refund', 'credit']),
          depositEventWindow,
        )).orderBy(desc(serviceDepositEvents.occurredAt), desc(serviceDepositEvents.id)).limit(100)
        depositMovements = movementRows.map(({ collectingBranchId, earnedBranchId, ...row }) => ({
          ...row, collectedBy: branchNames.get(collectingBranchId ?? '') ?? null,
          earnedBy: branchNames.get(earnedBranchId ?? '') ?? null,
        }))
        const depositRefundsDueWindow = windows.length
          ? (or(...windows.map(w => and(
              eq(serviceDepositRefunds.branchId, w.branchId),
              lt(serviceDepositRefunds.createdAt, w.cutoff),
              sql`NOT EXISTS (SELECT 1 FROM public.service_deposit_events payout
                WHERE payout.tenant_id = ${serviceDepositRefunds.tenantId} AND payout.refund_id = ${serviceDepositRefunds.id}
                AND payout.kind = 'refund' AND payout.occurred_at < ${w.cutoff.toISOString()}::timestamptz)`,
              sql`NOT EXISTS (SELECT 1 FROM public.service_deposit_refund_instructions instruction
                WHERE instruction.tenant_id = ${serviceDepositRefunds.tenantId} AND instruction.refund_id = ${serviceDepositRefunds.id}
                AND instruction.state IN ('rejected', 'confirmed') AND instruction.updated_at < ${w.cutoff.toISOString()}::timestamptz)`,
            ))) ?? sql`false`)
          : sql`false`
        depositRefundsDue = await db.select({
          branchId: serviceDepositRefunds.branchId, currency: serviceDepositRefunds.currency, amount: sum(serviceDepositRefunds.amount),
        }).from(serviceDepositRefunds).where(and(
          eq(serviceDepositRefunds.tenantId, tenantId), eq(serviceDepositRefunds.state, 'due'),
          depositRefundsDueWindow,
        )).groupBy(serviceDepositRefunds.branchId, serviceDepositRefunds.currency)
      }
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

      // The authorized closings bound the activity. Each sale or return stores its
      // own fee, and a sale is counted once if multiple closings match its opening.
      const deliveryActivity = closingEntries.length ? await db.selectDistinct({
        id: sales.id,
        isReturn: sales.isReturn,
        deliveryFeeCharged: sales.deliveryFeeCharged,
      }).from(sales).innerJoin(posClosingEntries, and(
        eq(sales.tenantId, posClosingEntries.tenantId),
        eq(sales.branchId, posClosingEntries.branchId),
        eq(sales.posOpeningEntryId, posClosingEntries.openingEntryId),
        lte(sales.createdAt, posClosingEntries.closingTime),
      )).where(and(
        eq(sales.tenantId, session.user.tenantId),
        inArray(posClosingEntries.id, closingEntries.map(entry => entry.id)),
        ne(posClosingEntries.status, 'cancelled'),
        ne(sales.status, 'void'),
        gt(sales.deliveryFeeCharged, '0'),
      )) : []
      const deliveryFees = sumMoney(
        deliveryActivity.map(activity => {
          const fee = includedDeliveryFee(activity)
          return activity.isReturn ? subMoney('0', fee, currency) : fee
        }),
        currency,
      )

      // Station 5.2: service gross and reversed in the shifts that are being
      // summarised, read once per invoice from its stored header.
      const serviceActivity = closingEntries.length ? await db.selectDistinct({
        id: sales.id,
        isReturn: sales.isReturn,
        serviceAmount: sales.serviceAmount,
      }).from(sales).innerJoin(posClosingEntries, and(
        eq(sales.tenantId, posClosingEntries.tenantId),
        eq(sales.branchId, posClosingEntries.branchId),
        eq(sales.posOpeningEntryId, posClosingEntries.openingEntryId),
        lte(sales.createdAt, posClosingEntries.closingTime),
      )).where(and(
        eq(sales.tenantId, session.user.tenantId),
        inArray(posClosingEntries.id, closingEntries.map(entry => entry.id)),
        ne(posClosingEntries.status, 'cancelled'),
        ne(sales.status, 'void'),
        gt(sales.serviceAmount, '0'),
      )) : []
      let serviceGross = '0'
      let serviceReversed = '0'
      for (const activity of serviceActivity) {
        // The column is nullable on the sales that never carried a service
        // charge: a null carries no money, and the filter above has already
        // excluded it, so the money helpers only ever receive a number.
        if (activity.serviceAmount === null) continue
        if (activity.isReturn) {
          serviceReversed = addMoney(serviceReversed, activity.serviceAmount, currency)
        } else {
          serviceGross = addMoney(serviceGross, activity.serviceAmount, currency)
        }
      }
      const serviceNet = subMoney(serviceGross, serviceReversed, currency)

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
          serviceGross,
          serviceReversed,
          serviceNet,
          ...(deliveryActivity.length > 0 && { deliveryFees }),
        },
        depositReceipts,
        depositRefunds,
        depositProviderReceipts,
        depositNetByMethod,
        depositNetTotals,
        depositProviderReviews: depositProviderReviews.map(row => ({
          ...row, branch: row.branchId ? branchNames.get(row.branchId) ?? null : null,
        })),
        depositProviderPending: depositProviderPending.map(row => ({
          ...row, branch: row.branchId ? branchNames.get(row.branchId) ?? null : null,
        })),
        depositProviderItemMeta,
        depositProviderItems,
        depositMovements,
        depositRefundsDue: depositRefundsDue.map(row => ({ ...row, branch: branchNames.get(row.branchId) ?? null })),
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
