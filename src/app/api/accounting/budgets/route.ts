import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { budgets, budgetItems, fiscalYears, costCenters, tenants } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc } from 'drizzle-orm'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { lockTenantUsageForGL, readMoneyAmount } from '@/lib/accounting/gl'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { budgetsListSchema, createBudgetSchema } from '@/lib/validation/schemas/accounting'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    const parsed = validateSearchParams(request, budgetsListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, status } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const conditions = []
      if (search) {
        conditions.push(ilike(budgets.name, `%${escapeLikePattern(search)}%`))
      }
      if (status) {
        conditions.push(sql`${budgets.status} = ${status}`)
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(budgets)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Fetch budgets with fiscal year and cost center names via joins
      const result = await db
        .select({
          id: budgets.id,
          tenantId: budgets.tenantId,
          name: budgets.name,
          fiscalYearId: budgets.fiscalYearId,
          costCenterId: budgets.costCenterId,
          status: budgets.status,
          createdAt: budgets.createdAt,
          updatedAt: budgets.updatedAt,
          fiscalYearName: fiscalYears.name,
          costCenterName: costCenters.name,
        })
        .from(budgets)
        .leftJoin(fiscalYears, eq(budgets.fiscalYearId, fiscalYears.id))
        .leftJoin(costCenters, eq(budgets.costCenterId, costCenters.id))
        .where(whereClause)
        .orderBy(desc(budgets.createdAt))
        .limit(Math.min(pageSize, 100))
        .offset(offset)

      return NextResponse.json({
        data: result,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/budgets', error)
    return NextResponse.json({ error: 'Failed to fetch budgets' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const tenantId = session!.user.tenantId

    return await withTenantTransaction(session!, async (tx) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const parsed = await validateBody(request, createBudgetSchema)
      if (!parsed.success) return parsed.response
      const { name, fiscalYearId, costCenterId, items } = parsed.data
      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(tx, tenantId)

      // Validate fiscal year if provided
      if (fiscalYearId) {
        const fy = await tx
          .select({ id: fiscalYears.id })
          .from(fiscalYears)
          .where(eq(fiscalYears.id, fiscalYearId))
          .limit(1)

        if (fy.length === 0) {
          return NextResponse.json(
            { error: 'Fiscal year not found' },
            { status: 404 }
          )
        }
      }

      // Station 0189: lock tenants FOR KEY SHARE unconditionally before
      // cost_centers and tenant_usage (slot 12), matching company deletion
      // (tenants FOR UPDATE -> child tables -> tenant_usage).
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Validate cost center if provided
      // Station 0189: cost_centers -> tenant_usage: the KEY SHARE on the cost
      // center is taken before the usage row (slot 12) is.
      if (costCenterId) {
        const cc = await tx
          .select({ id: costCenters.id })
          .from(costCenters)
          .where(eq(costCenters.id, costCenterId))
          .for('key share')
          .limit(1)

        if (cc.length === 0) {
          return NextResponse.json(
            { error: 'Cost center not found' },
            { status: 404 }
          )
        }
      }

      // Station 0189: the row of the usage of the company comes BEFORE the
      // budget (slot 12 of docs/pospay/LOCK_ORDER.md). The inserts below take
      // a KEY SHARE on `fiscal_years` and on `chart_of_accounts` through their
      // foreign keys (slot 13) BEFORE the trigger of the storage updates
      // `tenant_usage`, so a writer of the ledger that held the row of the
      // usage and asked for the year met these inserts in the opposite order
      // (40P01).
      await lockTenantUsageForGL(tx, tenantId)

      // Create budget
      const [newBudget] = await tx.insert(budgets).values({
        tenantId,
        name,
        fiscalYearId: fiscalYearId || null,
        costCenterId: costCenterId || null,
        status: 'draft',
      }).returning()

      // Create budget items if provided
      if (items && items.length > 0) {
        for (const item of items) {
          // The amounts arrive as decimal text; an amount with more decimals than
          // the currency has is refused instead of being rounded.
          const monthlyAmount = readMoneyAmount(item.monthlyAmount ?? '0', currency)
          const annualAmount = readMoneyAmount(item.annualAmount ?? '0', currency)
          if (monthlyAmount === null || annualAmount === null) {
            return NextResponse.json({
              error: 'Each budget item needs amounts with at most the decimals of the currency',
            }, { status: 400 })
          }

          await tx.insert(budgetItems).values({
            tenantId,
            budgetId: newBudget.id,
            accountId: item.accountId,
            monthlyAmount: toDbAmount(monthlyAmount, currency, { integerDigits: 13 }),
            annualAmount: toDbAmount(annualAmount, currency, { integerDigits: 13 }),
            controlAction: item.controlAction,
          })
        }
      }

      logAndBroadcast(tenantId, 'budget', 'created', newBudget.id)
      return NextResponse.json(newBudget)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/budgets', error)
    return NextResponse.json({ error: 'Failed to create budget' }, { status: 500 })
  }
}
