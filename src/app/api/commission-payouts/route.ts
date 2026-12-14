import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { commissionPayouts, commissions, users } from '@/lib/db/schema'
import { and, eq, sql, gte, lte, desc, isNull, ilike, or, type SQL } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { commissionPayoutsListSchema, createCommissionPayoutSchema } from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'
import { legacyEngineRefusalResponse, lockAndAssertLegacyEngine } from '@/lib/commissions/legacy-cutover'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import type { TenantDb } from '@/lib/db/tenant-context'

// GET all commission payouts for the tenant (with pagination and filters)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    // SEC-COMM-1: commission amounts and payout references are for the people
    // who manage commissions; staff read their own through /api/my/commissions.
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // The body of the request is read after the refusals of the person and
      // of the business type.
      const parsed = validateSearchParams(request, commissionPayoutsListSchema)
      if (!parsed.success) return parsed.response
      const { all, page, pageSize, search, userId, status, dateFrom, dateTo } = parsed.data

      // Build where conditions (tenantId filter handled by RLS)
      //
      // Station 4.6: this screen is the legacy payout history. A salon
      // commission statement shares the table and never appears here, so the
      // legacy origin is part of every query of this handler.
      const conditions: Array<SQL | undefined> = [eq(commissionPayouts.origin, 'legacy')]

      if (userId) {
        conditions.push(eq(commissionPayouts.userId, userId))
      }
      if (status) {
        conditions.push(eq(commissionPayouts.status, status))
      }
      if (dateFrom) {
        conditions.push(gte(commissionPayouts.createdAt, new Date(dateFrom)))
      }
      if (dateTo) {
        const endDate = new Date(dateTo)
        endDate.setHours(23, 59, 59, 999)
        conditions.push(lte(commissionPayouts.createdAt, endDate))
      }
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(commissionPayouts.payoutNo, `%${escaped}%`)
          )
        )
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Return all payouts
      if (all) {
        const result = await db
          .select({
            id: commissionPayouts.id,
            tenantId: commissionPayouts.tenantId,
            payoutNo: commissionPayouts.payoutNo,
            userId: commissionPayouts.userId,
            periodStart: commissionPayouts.periodStart,
            periodEnd: commissionPayouts.periodEnd,
            totalAmount: commissionPayouts.totalAmount,
            commissionsCount: commissionPayouts.commissionsCount,
            status: commissionPayouts.status,
            paymentMethod: commissionPayouts.paymentMethod,
            paymentReference: commissionPayouts.paymentReference,
            paidAt: commissionPayouts.paidAt,
            paidBy: commissionPayouts.paidBy,
            approvedBy: commissionPayouts.approvedBy,
            approvedAt: commissionPayouts.approvedAt,
            notes: commissionPayouts.notes,
            createdBy: commissionPayouts.createdBy,
            createdAt: commissionPayouts.createdAt,
            userName: users.fullName,
          })
          .from(commissionPayouts)
          .leftJoin(users, eq(commissionPayouts.userId, users.id))
          .where(whereClause)
          .orderBy(desc(commissionPayouts.createdAt))
          .limit(1000)

        return NextResponse.json(result)
      }

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(commissionPayouts)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Get paginated results with joins
      const result = await db
        .select({
          id: commissionPayouts.id,
          tenantId: commissionPayouts.tenantId,
          payoutNo: commissionPayouts.payoutNo,
          userId: commissionPayouts.userId,
          periodStart: commissionPayouts.periodStart,
          periodEnd: commissionPayouts.periodEnd,
          totalAmount: commissionPayouts.totalAmount,
          commissionsCount: commissionPayouts.commissionsCount,
          status: commissionPayouts.status,
          paymentMethod: commissionPayouts.paymentMethod,
          paymentReference: commissionPayouts.paymentReference,
          paidAt: commissionPayouts.paidAt,
          paidBy: commissionPayouts.paidBy,
          approvedBy: commissionPayouts.approvedBy,
          approvedAt: commissionPayouts.approvedAt,
          notes: commissionPayouts.notes,
          createdBy: commissionPayouts.createdBy,
          createdAt: commissionPayouts.createdAt,
          userName: users.fullName,
        })
        .from(commissionPayouts)
        .leftJoin(users, eq(commissionPayouts.userId, users.id))
        .where(whereClause)
        .orderBy(desc(commissionPayouts.createdAt))
        .limit(pageSize)
        .offset(offset)

      // Calculate totals for the current filter
      const [totals] = await db
        .select({
          totalAmount: sql<string>`COALESCE(SUM(CAST(${commissionPayouts.totalAmount} AS DECIMAL)), 0)`,
          totalCount: sql<number>`COALESCE(SUM(${commissionPayouts.commissionsCount}), 0)`,
        })
        .from(commissionPayouts)
        .where(whereClause)

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
        summary: {
          totalAmount: totals.totalAmount,
          totalCommissionsCount: Number(totals.totalCount),
        },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/commission-payouts', error)
    return NextResponse.json({ error: 'Failed to fetch commission payouts' }, { status: 500 })
  }
}

// POST create new commission payout
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    const currentUserId = await resolveUserIdRequired(session)

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
      if (businessRefusal) return businessRefusal

      // Station 4.6: the creation of a legacy payout is a write of the legacy
      // engine, so it takes the advisory lock of the cutover FIRST, inside
      // this transaction, BEFORE it reads anything of the company: the
      // currency of the company and the person of the payout are read under
      // the lock.
      //
      // The lock is taken first and the business type of the company is read
      // AFTER it, from the database: the value of the session is never the
      // authority, because a session that was opened before the cutover still
      // carries the business type the company had before it. A company that
      // became a salon is refused with 404 and NOTHING is written.
      await lockAndAssertLegacyEngine(db as unknown as TenantDb, session.user.tenantId)

      const parsed = await validateBody(request, createCommissionPayoutSchema)
      if (!parsed.success) return parsed.response
      const { userId, periodStart, periodEnd, notes } = parsed.data
      const startDate = new Date(periodStart)
      const endDate = new Date(periodEnd)

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // Verify user exists
      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
      })
      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      // Create payout and link commissions in transaction (all inside tx to prevent double-payout)
      const result = await db.transaction(async (tx) => {
        // Station 4.6: the advisory lock of the cutover, the SAME lock the
        // cutover of the company to the salon takes around its count and its
        // switch, is ALREADY held by this transaction: it was taken first,
        // before the first read of the company. A payout that is written
        // while the cutover runs therefore waits for the cutover, and the
        // cutover never counts a set of rows that this write has already
        // changed.
        //
        // Find all approved commissions for user in period without payoutId (inside tx with lock)
        const eligibleCommissions = await tx
          .select()
          .from(commissions)
          .where(and(
            eq(commissions.userId, userId),
            eq(commissions.status, 'approved'),
            isNull(commissions.payoutId),
            gte(commissions.createdAt, startDate),
            lte(commissions.createdAt, new Date(endDate.getTime() + 24 * 60 * 60 * 1000 - 1))
          ))
          .for('update')

        if (eligibleCommissions.length === 0) {
          throw new Error('NO_ELIGIBLE_COMMISSIONS')
        }

        // The quota of the company is asked after the refusals of the person
        // (403), of the business type (404) and of the body of the request
        // (400), and after EVERY refusal that can be decided without a
        // write: a request that is refused for a reason of its own (there is
        // no eligible commission to pay) never reaches the quota of the
        // plan. The quota is asked before the first write of the payout, so
        // a refused request writes nothing.
        // The quota is asked ON the transaction of the writer: a second
        // connection would read outside the transaction that holds the lock
        // of the cutover.
        const quotaError = await requireQuota(
          session.user.tenantId,
          'standard',
          undefined,
          tx as unknown as TenantDb,
        )
        if (quotaError) return { kind: 'quota' as const, response: quotaError }

        // Calculate total amount
        const totalAmountStr = sumMoney(
          eligibleCommissions.map((c) => c.commissionAmount),
          currency,
        )

        // Generate payoutNo with lock inside the transaction
        const payoutNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.commissionPayout)

        // Create payout record
        const [newPayout] = await tx.insert(commissionPayouts).values({
          tenantId: session.user.tenantId,
          payoutNo,
          userId,
          periodStart: periodStart,
          periodEnd: periodEnd,
          totalAmount: toDbAmount(totalAmountStr, currency, { integerDigits: 11 }),
          commissionsCount: eligibleCommissions.length,
          status: 'draft',
          notes: notes || null,
          createdBy: currentUserId,
        }).returning()

        // Link commissions to payout
        for (const commission of eligibleCommissions) {
          await tx.update(commissions)
            .set({ payoutId: newPayout.id })
            .where(eq(commissions.id, commission.id))
        }

        return {
          kind: 'created' as const,
          payout: newPayout,
          count: eligibleCommissions.length,
          total: Number(totalAmountStr),
        }
      })

      // The quota of the plan refused the request: nothing was written, and
      // the answer of the plan is the answer of the route.
      if (result.kind === 'quota') return result.response
      const { payout, count, total } = result

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'commission-payout', 'created', payout.id)
      logAndBroadcast(session.user.tenantId, 'commission', 'updated', 'bulk')

      return NextResponse.json({
        ...payout,
        commissionsIncluded: count,
        totalAmount: total,
      })
    })
  } catch (error) {
    // Station 4.6: the refusal of the legacy engine (the company is a salon
    // when the lock is taken) is a 404 and not a server fault.
    const legacyRefusal = legacyEngineRefusalResponse(error)
    if (legacyRefusal) return legacyRefusal

    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    const err = error as Error
    if (err.message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    if (err.message === 'NO_ELIGIBLE_COMMISSIONS') {
      return NextResponse.json({
        error: 'No approved commissions found for this user in the specified period'
      }, { status: 400 })
    }
    logError('api/commission-payouts', error)
    return NextResponse.json({ error: 'Failed to create commission payout' }, { status: 500 })
  }
}
