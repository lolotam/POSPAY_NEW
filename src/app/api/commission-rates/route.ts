import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissionRates, users, serviceTypes, categories } from '@/lib/db/schema'
import { and, eq, sql, isNull } from 'drizzle-orm'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { commissionRatesListSchema, createCommissionRateSchema } from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET all commission rates for the tenant (with pagination and filters)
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

    // The legacy engine of the commissions belongs to the companies that do
    // not run the engine of the salon: a salon gets 404 and never learns that
    // the route exists.
    const businessRefusal = requireNonSalonBusinessType(session.user.businessType)
    if (businessRefusal) return businessRefusal

    const parsed = validateSearchParams(request, commissionRatesListSchema)
    if (!parsed.success) return parsed.response
    const { all, page, pageSize, userId, serviceTypeId, categoryId, activeOnly } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where conditions (tenantId filter handled by RLS)
      const conditions = []

      if (userId) {
        conditions.push(eq(commissionRates.userId, userId))
      }
      if (serviceTypeId) {
        conditions.push(eq(commissionRates.serviceTypeId, serviceTypeId))
      }
      if (categoryId) {
        conditions.push(eq(commissionRates.categoryId, categoryId))
      }
      if (activeOnly) {
        conditions.push(eq(commissionRates.isActive, true))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Return all rates (for dropdowns or full list)
      if (all) {
        const result = await db
          .select({
            id: commissionRates.id,
            tenantId: commissionRates.tenantId,
            userId: commissionRates.userId,
            serviceTypeId: commissionRates.serviceTypeId,
            categoryId: commissionRates.categoryId,
            rate: commissionRates.rate,
            rateType: commissionRates.rateType,
            isActive: commissionRates.isActive,
            userName: users.fullName,
            serviceTypeName: serviceTypes.name,
            categoryName: categories.name,
          })
          .from(commissionRates)
          .leftJoin(users, eq(commissionRates.userId, users.id))
          .leftJoin(serviceTypes, eq(commissionRates.serviceTypeId, serviceTypes.id))
          .leftJoin(categories, eq(commissionRates.categoryId, categories.id))
          .where(whereClause)
          .orderBy(commissionRates.rate)
          .limit(1000)

        return NextResponse.json(result)
      }

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(commissionRates)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Get paginated results with joins
      const result = await db
        .select({
          id: commissionRates.id,
          tenantId: commissionRates.tenantId,
          userId: commissionRates.userId,
          serviceTypeId: commissionRates.serviceTypeId,
          categoryId: commissionRates.categoryId,
          rate: commissionRates.rate,
          rateType: commissionRates.rateType,
          isActive: commissionRates.isActive,
          userName: users.fullName,
          serviceTypeName: serviceTypes.name,
          categoryName: categories.name,
        })
        .from(commissionRates)
        .leftJoin(users, eq(commissionRates.userId, users.id))
        .leftJoin(serviceTypes, eq(commissionRates.serviceTypeId, serviceTypes.id))
        .leftJoin(categories, eq(commissionRates.categoryId, categories.id))
        .where(whereClause)
        .orderBy(commissionRates.rate)
        .limit(pageSize)
        .offset(offset)

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    logError('api/commission-rates', error)
    return NextResponse.json({ error: 'Failed to fetch commission rates' }, { status: 500 })
  }
}

// POST create new commission rate
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session!.user.businessType)
      if (businessRefusal) return businessRefusal

      const parsed = await validateBody(request, createCommissionRateSchema)
      if (!parsed.success) return parsed.response
      const { userId, serviceTypeId, categoryId, rate, rateType } = parsed.data

      const currency = await getTenantCurrency(db, session!.user.tenantId)
      let dbRate = String(rate)
      if (rateType === 'fixed') {
        const rateText = toAmountText(rate)
        const valid = parseMoneyInput(rateText, currency)
        if (!valid.ok) {
          return NextResponse.json(
            { error: `Fixed rate is not valid for ${currency}: ${valid.reason}` },
            { status: 400 },
          )
        }
        dbRate = toDbAmount(rateText, currency, { integerDigits: 4 })
      }
      // Check for duplicate rate configuration (same user/serviceType/category combination)
      const existingRate = await db.query.commissionRates.findFirst({
        where: and(
          userId ? eq(commissionRates.userId, userId) : isNull(commissionRates.userId),
          serviceTypeId ? eq(commissionRates.serviceTypeId, serviceTypeId) : isNull(commissionRates.serviceTypeId),
          categoryId ? eq(commissionRates.categoryId, categoryId) : isNull(commissionRates.categoryId),
          eq(commissionRates.isActive, true)
        ),
      })

      if (existingRate) {
        return NextResponse.json({
          error: 'A commission rate with this configuration already exists'
        }, { status: 400 })
      }

      // Validate references exist if provided
      if (userId) {
        const user = await db.query.users.findFirst({
          where: eq(users.id, userId),
        })
        if (!user) {
          return NextResponse.json({ error: 'User not found' }, { status: 400 })
        }
      }

      if (serviceTypeId) {
        const serviceType = await db.query.serviceTypes.findFirst({
          where: eq(serviceTypes.id, serviceTypeId),
        })
        if (!serviceType) {
          return NextResponse.json({ error: 'Service type not found' }, { status: 400 })
        }
      }

      if (categoryId) {
        const category = await db.query.categories.findFirst({
          where: eq(categories.id, categoryId),
        })
        if (!category) {
          return NextResponse.json({ error: 'Category not found' }, { status: 400 })
        }
      }

      // The quota of the company is asked after the refusals of the person
      // (403), of the business type (404) and of the body of the request
      // (400), and after every refusal that can be decided without a write:
      // a request that is refused for a reason of its own never reaches the
      // quota of the plan.
      const quotaError = await requireQuota(session!.user.tenantId, 'standard', undefined, db)
      if (quotaError) return quotaError

      const [newRate] = await db.insert(commissionRates).values({
        tenantId: session!.user.tenantId,
        userId: userId || null,
        serviceTypeId: serviceTypeId || null,
        categoryId: categoryId || null,
        rate: dbRate,
        rateType,
        isActive: true,
      }).returning()

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'commission-rate', 'created', newRate.id)

      return NextResponse.json(newRate)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/commission-rates', error)
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to create commission rate' }, { status: 500 })
  }
}
