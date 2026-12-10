import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { dealers, warehouses } from '@/lib/db/schema'
import { eq, and, or, ilike, desc, sql } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requirePermission } from '@/lib/auth/roles'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { dealersListSchema, createDealerSchema } from '@/lib/validation/schemas/dealership'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (PM decision 2026-12-10, appendix A): the
      // dealers screen is company-only, so a scoped person is refused before
      // the query string is read and before any row is looked up.
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, dealersListSchema)
      if (!parsed.success) return parsed.response
      const { search, status, type, page, pageSize, all } = parsed.data

      const conditions = []
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(or(
          ilike(dealers.name, `%${escaped}%`),
          ilike(dealers.code, `%${escaped}%`),
          ilike(dealers.territory, `%${escaped}%`),
          ilike(dealers.contactPerson, `%${escaped}%`)
        ))
      }
      if (status) conditions.push(eq(dealers.status, status))
      if (type) conditions.push(eq(dealers.type, type))
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(dealers)
        .leftJoin(warehouses, eq(dealers.warehouseId, warehouses.id))
        .where(whereClause)

      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db
        .select({
          dealer: dealers,
          warehouseName: warehouses.name,
        })
        .from(dealers)
        .leftJoin(warehouses, eq(dealers.warehouseId, warehouses.id))
        .where(whereClause)
        .orderBy(desc(dealers.createdAt))
        .limit(limit)
        .offset(offset ?? 0)

      const data = result.map(r => ({ ...r.dealer, warehouseName: r.warehouseName }))

      if (all) return NextResponse.json(data)
      return NextResponse.json({
        data,
        pagination: { page, pageSize, total: totalCount, totalPages: Math.ceil(totalCount / pageSize) }
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('GET /api/dealers', error)
    return NextResponse.json({ error: 'Failed to fetch dealers' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError
    // Station 1.9b, disposition C (PM decision 2026-12-10, appendix A): the
    // dealers screen is company-only, so a scoped person is refused before the
    // quota lookup and before the body is read.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })
    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError
    const parsed = await validateBody(request, createDealerSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of the credit limit.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the credit limit is checked against it.
      let creditLimit: string | null = null
      if (body.creditLimit != null) {
        const parsed = parseMoneyInput(toAmountText(body.creditLimit), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `Credit limit is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
        creditLimit = parsed.value
      }

      // Check for duplicate code
      const [existing] = await db.select().from(dealers)
        .where(eq(dealers.code, body.code))
      if (existing) {
        return NextResponse.json({ error: 'Dealer code already exists' }, { status: 400 })
      }

      const [dealer] = await db.insert(dealers).values({
        tenantId: session.user.tenantId,
        name: body.name,
        code: body.code,
        type: body.type,
        contactPerson: body.contactPerson || null,
        email: body.email || null,
        phone: body.phone || null,
        address: body.address || null,
        warehouseId: body.warehouseId || null,
        territory: body.territory || null,
        commissionRate: body.commissionRate != null ? String(body.commissionRate) : null,
        creditLimit: creditLimit !== null
          ? toDbAmount(creditLimit, currency, { integerDigits: 13 })
          : null,
        paymentTermDays: body.paymentTermDays,
        status: body.status,
        contractStartDate: body.contractStartDate || null,
        contractEndDate: body.contractEndDate || null,
        notes: body.notes || null,
      }).returning()

      logAndBroadcast(session.user.tenantId, 'dealer', 'created', dealer.id, {
        userId: session.user.id,
        description: `Created dealer ${body.name} (${body.code})`,
      })

      return NextResponse.json(dealer, { status: 201 })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('POST /api/dealers', error)
    // A credit limit that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to create dealer' }, { status: 500 })
  }
}
