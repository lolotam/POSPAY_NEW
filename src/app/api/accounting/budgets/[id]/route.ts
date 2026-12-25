import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { budgets, budgetItems, costCenters, tenants } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { lockTenantUsageForGL, readMoneyAmount } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateBudgetSchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))
      const budget = await db.query.budgets.findFirst({
        where: eq(budgets.id, id),
        with: {
          fiscalYear: true,
          costCenter: true,
          items: {
            with: {
              account: true,
            },
          },
        },
      })

      if (!budget) {
        return NextResponse.json({ error: 'Budget not found' }, { status: 404 })
      }

      return NextResponse.json(budget)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/budgets/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch budget' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId

    return await withTenantTransaction(session!, async (tx) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateBudgetSchema)
      if (!parsed.success) return parsed.response
      const { expectedUpdatedAt, ...updateFields } = parsed.data
      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(tx, tenantId)

      // Station 0189: lock tenants FOR KEY SHARE unconditionally before
      // cost_centers, tenant_usage (slot 12), and budgets, matching company
      // deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Station 0189: a cost center the budget is going to name is taken
      // first (KEY SHARE): cost_centers -> tenant_usage -> budgets.
      if (typeof updateFields.costCenterId === 'string' && updateFields.costCenterId) {
        await tx.select({ id: costCenters.id }).from(costCenters)
          .where(and(eq(costCenters.tenantId, tenantId), eq(costCenters.id, updateFields.costCenterId)))
          .for('key share')
          .limit(1)
      }

      // Station 0189: lock tenant_usage (slot 12) BEFORE budgets FOR UPDATE
      // and before budget_items delete/insert (whose FKs lock fiscal_years /
      // chart_of_accounts at slot 13 before track_storage fires).
      await lockTenantUsageForGL(tx, tenantId)

      // Lock the row for update to prevent race conditions
      // Station 0189: PUT writes non-key columns only, so NO KEY UPDATE still
      // serializes with PUT / DELETE, and stays compatible with
      // RI_FKey_noaction_del (KEY SHARE).
      const [current] = await tx.select().from(budgets)
        .where(eq(budgets.id, id))
        .for('no key update')

      if (!current) {
        throw new Error('NOT_FOUND')
      }

      // Optimistic locking: check for concurrent modification
      if (expectedUpdatedAt) {
        const clientTime = new Date(expectedUpdatedAt).getTime()
        const serverTime = current.updatedAt ? new Date(current.updatedAt).getTime() : 0
        if (serverTime > clientTime) {
          throw new Error('CONFLICT')
        }
      }

      // Build update data - only include provided fields
      const updateData: Record<string, unknown> = {
        updatedAt: new Date(),
      }

      if (updateFields.name !== undefined) updateData.name = updateFields.name
      if (updateFields.fiscalYearId !== undefined) updateData.fiscalYearId = updateFields.fiscalYearId || null
      if (updateFields.costCenterId !== undefined) updateData.costCenterId = updateFields.costCenterId || null
      if (updateFields.status !== undefined) updateData.status = updateFields.status

      const [updated] = await tx.update(budgets)
        .set(updateData)
        .where(eq(budgets.id, id))
        .returning()

      // If items are provided, replace all items
      if (updateFields.items && Array.isArray(updateFields.items)) {
        // Delete existing items
        await tx.delete(budgetItems).where(eq(budgetItems.budgetId, id))

        // Insert new items
        for (const item of updateFields.items) {
          if (!item.accountId) continue

          // The amounts arrive as decimal text; an amount with more decimals than
          // the currency has is refused instead of being rounded.
          const monthlyAmount = readMoneyAmount(item.monthlyAmount || '0', currency)
          const annualAmount = readMoneyAmount(item.annualAmount || '0', currency)
          if (monthlyAmount === null || annualAmount === null) {
            throw new Error('MONEY_INPUT: Each budget item needs amounts with at most the decimals of the currency')
          }

          await tx.insert(budgetItems).values({
            tenantId,
            budgetId: id,
            accountId: item.accountId,
            monthlyAmount: toDbAmount(monthlyAmount, currency, { integerDigits: 13 }),
            annualAmount: toDbAmount(annualAmount, currency, { integerDigits: 13 }),
            controlAction: item.controlAction || 'warn',
          })
        }
      }

      logAndBroadcast(tenantId, 'budget', 'updated', id)
      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const err = error as Error
    if (err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 })
    }
    if (err.message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This record was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    if (err.message?.startsWith('MONEY_INPUT:')) {
      return NextResponse.json(
        { error: err.message.replace('MONEY_INPUT: ', '') },
        { status: 400 }
      )
    }
    logError('api/accounting/budgets/[id]', error)
    return NextResponse.json({ error: 'Failed to update budget' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session!.user.tenantId

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      // Station 0189: lock tenants FOR KEY SHARE before tenant_usage (slot 12)
      // and budgets FOR UPDATE, matching company deletion (tenants FOR UPDATE
      // -> child tables -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Station 0189: lock tenant_usage (slot 12) BEFORE budgets FOR UPDATE
      // and cascade-deleting budget_items (whose trigger updates tenant_usage).
      await lockTenantUsageForGL(db, tenantId)

      const [existing] = await db
        .select()
        .from(budgets)
        .where(eq(budgets.id, id))
        .for('update')
        .limit(1)

      if (!existing) {
        return NextResponse.json({ error: 'Budget not found' }, { status: 404 })
      }

      // Only allow deleting draft budgets
      if (existing.status !== 'draft') {
        return NextResponse.json(
          { error: 'Only draft budgets can be deleted' },
          { status: 400 }
        )
      }

      // Budget items will be cascade-deleted due to onDelete: 'cascade'
      await db.delete(budgets).where(eq(budgets.id, id))

      logAndBroadcast(tenantId, 'budget', 'deleted', id)
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/budgets/[id]', error)
    return NextResponse.json({ error: 'Failed to delete budget' }, { status: 500 })
  }
}
