import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { dunningTypes } from '@/lib/db/schema'
import { ilike, sql, and } from 'drizzle-orm'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { dunningTypesListSchema, createDunningTypeSchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
  const qp = validateSearchParams(request, dunningTypesListSchema)
  if (!qp.success) return qp.response

  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const { search, all, page, pageSize } = qp.data

    const conditions = []
    if (search) conditions.push(ilike(dunningTypes.name, `%${escapeLikePattern(search)}%`))
    const where = conditions.length > 0 ? and(...conditions) : undefined

    if (all) {
      const data = await db.select().from(dunningTypes).where(where).orderBy(dunningTypes.startDay).limit(1000)
      return NextResponse.json(data)
    }

    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(dunningTypes).where(where)
    const data = await db.select().from(dunningTypes).where(where)
      .orderBy(dunningTypes.startDay).limit(pageSize).offset((page - 1) * pageSize)

    return NextResponse.json({ data, pagination: { page, pageSize, total: count, totalPages: Math.ceil(count / pageSize) } })
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function POST(request: NextRequest) {
  try {
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, db)
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createDunningTypeSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    // The currency of the tenant decides the decimals of the fee.
    const currency = await getTenantCurrency(db, session.user.tenantId)
    const dunningFee = readMoneyAmount(body.dunningFee, currency)
    if (dunningFee === null) {
      return NextResponse.json({
        error: 'The dunning fee must have at most the decimals of the currency',
      }, { status: 400 })
    }

    const [dt] = await db.insert(dunningTypes).values({
      tenantId: session.user.tenantId,
      name: body.name,
      startDay: body.startDay,
      endDay: body.endDay,
      dunningFee: toDbAmount(dunningFee, currency, { integerDigits: 11 }),
      // The interest rate is a percentage, not money.
      interestRate: String(body.interestRate),
      bodyText: body.bodyText || null,
      isActive: body.isActive,
    }).returning()

    logAndBroadcast(session.user.tenantId, 'dunning-type', 'created', dt.id)
    return NextResponse.json(dt, { status: 201 })
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
