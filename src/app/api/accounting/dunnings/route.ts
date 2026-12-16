import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { dunnings, dunningTypes, customers, sales } from '@/lib/db/schema'
import { eq, desc, and, ilike, sql, or } from 'drizzle-orm'
import { mulMoney, mulDivMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText } from '@/lib/utils/money-values'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { dunningsListSchema, createDunningSchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const qp = validateSearchParams(request, dunningsListSchema)
    if (!qp.success) return qp.response

    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the dunning screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const { search, status, customerId, page, pageSize } = qp.data

      const conditions = []
      if (search) {
        conditions.push(or(
          ilike(dunnings.dunningNumber, `%${escapeLikePattern(search)}%`),
        ))
      }
      if (status) conditions.push(eq(dunnings.status, status))
      if (customerId) conditions.push(eq(dunnings.customerId, customerId))
      const where = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(dunnings).where(where)
      const data = await db.select({
        id: dunnings.id,
        dunningNumber: dunnings.dunningNumber,
        dunningTypeId: dunnings.dunningTypeId,
        customerId: dunnings.customerId,
        saleId: dunnings.saleId,
        outstandingAmount: dunnings.outstandingAmount,
        dunningFee: dunnings.dunningFee,
        dunningInterest: dunnings.dunningInterest,
        grandTotal: dunnings.grandTotal,
        status: dunnings.status,
        sentAt: dunnings.sentAt,
        createdAt: dunnings.createdAt,
        dunningTypeName: dunningTypes.name,
        customerName: customers.name,
      })
        .from(dunnings)
        .leftJoin(dunningTypes, eq(dunnings.dunningTypeId, dunningTypes.id))
        .leftJoin(customers, eq(dunnings.customerId, customers.id))
        .where(where)
        .orderBy(desc(dunnings.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return NextResponse.json({ data, pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) } })
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return result
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, disposition C (B7): the dunning screen has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const denied = requirePermission(session, 'manageAccounting')
      if (denied) return denied

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
      if (quotaError) return quotaError

      const tenantId = session.user.tenantId
      const parsed = await validateBody(request, createDunningSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data

      // The currency of the tenant decides the decimals of every amount.
      const currency = await getTenantCurrency(tx, tenantId)

      // Generate dunning number
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('dunning_' || ${tenantId}))`)
      const [maxResult] = await tx.select({
        maxNum: sql<string>`COALESCE(MAX(CAST(SUBSTRING(${dunnings.dunningNumber} FROM 5) AS integer)), 0)`,
      }).from(dunnings)
      const dunningNumber = `DUN-${String(Number(maxResult?.maxNum || 0) + 1).padStart(4, '0')}`

      // Get sale outstanding
      const [sale] = await tx.select().from(sales).where(eq(sales.id, body.saleId))
      if (!sale) return NextResponse.json({ error: 'Sale not found' }, { status: 404 })

      const outstandingAmount = subMoney(sale.total, sale.paidAmount, currency)

      // Get dunning type for fee/interest
      const [dt] = await tx.select().from(dunningTypes).where(eq(dunningTypes.id, body.dunningTypeId))
      const dunningFee = moneyText(dt?.dunningFee || '0', currency)
      // The interest rate is a percentage, not money; the days are a day count.
      const interestRate = dt?.interestRate || '0'
      const days = dt?.endDay || 30
      // The interest is the outstanding amount times the rate over a year, for the
      // dunning window: one exact step, rounded once at the currency's decimals.
      const rateTimesDays = mulMoney(interestRate, String(days), currency)
      const dunningInterest = mulDivMoney(outstandingAmount, rateTimesDays, '36500', currency)
      const grandTotal = sumMoney([outstandingAmount, dunningFee, dunningInterest], currency)

      const [dunning] = await tx.insert(dunnings).values({
        tenantId,
        dunningNumber,
        dunningTypeId: body.dunningTypeId,
        customerId: body.customerId,
        saleId: body.saleId,
        outstandingAmount: toDbAmount(outstandingAmount, currency, { integerDigits: 13 }),
        dunningFee: toDbAmount(dunningFee, currency, { integerDigits: 11 }),
        dunningInterest: toDbAmount(dunningInterest, currency, { integerDigits: 11 }),
        grandTotal: toDbAmount(grandTotal, currency, { integerDigits: 13 }),
        status: 'draft',
        createdBy: session.user.id,
      }).returning()

      logAndBroadcast(tenantId, 'dunning', 'created', dunning.id)
      return NextResponse.json(dunning, { status: 201 })
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    return result
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
