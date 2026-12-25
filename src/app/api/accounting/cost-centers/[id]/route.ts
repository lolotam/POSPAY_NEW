import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import {
  costCenters,
  glEntries,
  accountingSettings,
  posProfiles,
  workOrders,
  sales,
  purchases,
  stockMovements,
  purchaseRequisitions,
  journalEntryItems,
  budgets,
  paymentEntryDeductions,
  tenants,
} from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateCostCenterSchema } from '@/lib/validation/schemas/accounting'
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
      const costCenter = await db.query.costCenters.findFirst({
        where: eq(costCenters.id, id),
        with: { children: true },
      })

      if (!costCenter) {
        return NextResponse.json({ error: 'Cost center not found' }, { status: 404 })
      }

      return NextResponse.json(costCenter)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/cost-centers/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch cost center' }, { status: 500 })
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

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateCostCenterSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data
      const existing = await db.query.costCenters.findFirst({
        where: eq(costCenters.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Cost center not found' }, { status: 404 })
      }

      // Build update data - only include provided fields
      const updateData: Record<string, unknown> = {
        updatedAt: new Date(),
      }

      if (body.name !== undefined) updateData.name = body.name
      if (body.parentId !== undefined) updateData.parentId = body.parentId || null
      if (body.isGroup !== undefined) updateData.isGroup = body.isGroup
      if (body.isActive !== undefined) updateData.isActive = body.isActive

      // If changing parentId, validate the parent
      if (body.parentId) {
        // Prevent setting self as parent
        if (body.parentId === id) {
          return NextResponse.json(
            { error: 'A cost center cannot be its own parent' },
            { status: 400 }
          )
        }

        const parent = await db
          .select({ id: costCenters.id, isGroup: costCenters.isGroup })
          .from(costCenters)
          .where(eq(costCenters.id, body.parentId))
          .limit(1)

        if (parent.length === 0) {
          return NextResponse.json(
            { error: 'Parent cost center not found' },
            { status: 404 }
          )
        }

        if (!parent[0].isGroup) {
          return NextResponse.json(
            { error: 'Parent cost center must be a group' },
            { status: 400 }
          )
        }
      }

      // If changing isGroup from true to false, check for children
      if (body.isGroup === false && existing.isGroup) {
        const [{ childCount }] = await db
          .select({ childCount: sql<number>`count(*)::int` })
          .from(costCenters)
          .where(eq(costCenters.parentId, id))

        if (Number(childCount) > 0) {
          return NextResponse.json(
            { error: 'Cannot unset group flag on a cost center with children' },
            { status: 400 }
          )
        }
      }

      const [updated] = await db.update(costCenters)
        .set(updateData)
        .where(eq(costCenters.id, id))
        .returning()

      if (!updated) {
        return NextResponse.json({ error: 'Cost center not found' }, { status: 404 })
      }

      logAndBroadcast(tenantId, 'cost-center', 'updated', id)
      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/cost-centers/[id]', error)
    return NextResponse.json({ error: 'Failed to update cost center' }, { status: 500 })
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
      const costCenter = await db.query.costCenters.findFirst({
        where: eq(costCenters.id, id),
      })

      if (!costCenter) {
        return NextResponse.json({ error: 'Cost center not found' }, { status: 404 })
      }

      // Station 0189: lock tenants FOR KEY SHARE before accounting_settings
      // and cost_centers, matching company deletion (tenants FOR UPDATE ->
      // child tables -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Station 0189: accounting_settings -> cost_centers, in the order of
      // docs/pospay/LOCK_ORDER.md. The settings row of the company is taken
      // (KEY SHARE) before the cost center goes, because it may name the cost
      // center in its default column (NO ACTION: the settings row would get a
      // KEY SHARE lock from the final statement).
      await db.select({ id: accountingSettings.id }).from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId))
        .for('key share')
        .limit(1)

      const [lockedCostCenter] = await db.select({ id: costCenters.id }).from(costCenters)
        .where(and(eq(costCenters.tenantId, tenantId), eq(costCenters.id, id)))
        .for('update')
        .limit(1)
      if (!lockedCostCenter) {
        return NextResponse.json({ error: 'Cost center not found' }, { status: 404 })
      }

      // Reference checks, plain reads with no row lock, under cost_centers FOR
      // UPDATE. The 11 foreign-key tables referencing cost_centers(id) (gl_entries,
      // pos_profiles, work_orders, sales, purchases, stock_movements,
      // purchase_requisitions, accounting_settings, journal_entry_items, budgets,
      // payment_entry_deductions) take KEY SHARE on cost_centers to name it; FOR
      // UPDATE refuses that, so RI_FKey_noaction_del matches 0 rows and takes 0 locks
      // on them. cost_centers.parent_id is an application check, with no DB foreign key.
      const [childRef] = await db.select({ id: costCenters.id }).from(costCenters)
        .where(and(eq(costCenters.tenantId, tenantId), eq(costCenters.parentId, id)))
        .limit(1)
      if (childRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center with child cost centers' },
          { status: 400 }
        )
      }

      const [glEntryRef] = await db.select({ id: glEntries.id }).from(glEntries)
        .where(and(eq(glEntries.tenantId, tenantId), eq(glEntries.costCenterId, id)))
        .limit(1)
      if (glEntryRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center with existing GL entries' },
          { status: 400 }
        )
      }

      const [posProfileRef] = await db.select({ id: posProfiles.id }).from(posProfiles)
        .where(and(eq(posProfiles.tenantId, tenantId), eq(posProfiles.costCenterId, id)))
        .limit(1)
      if (posProfileRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [workOrderRef] = await db.select({ id: workOrders.id }).from(workOrders)
        .where(and(eq(workOrders.tenantId, tenantId), eq(workOrders.costCenterId, id)))
        .limit(1)
      if (workOrderRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [saleRef] = await db.select({ id: sales.id }).from(sales)
        .where(and(eq(sales.tenantId, tenantId), eq(sales.costCenterId, id)))
        .limit(1)
      if (saleRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [purchaseRef] = await db.select({ id: purchases.id }).from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), eq(purchases.costCenterId, id)))
        .limit(1)
      if (purchaseRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [stockMovementRef] = await db.select({ id: stockMovements.id }).from(stockMovements)
        .where(and(eq(stockMovements.tenantId, tenantId), eq(stockMovements.costCenterId, id)))
        .limit(1)
      if (stockMovementRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [purchaseRequisitionRef] = await db.select({ id: purchaseRequisitions.id }).from(purchaseRequisitions)
        .where(and(eq(purchaseRequisitions.tenantId, tenantId), eq(purchaseRequisitions.costCenterId, id)))
        .limit(1)
      if (purchaseRequisitionRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [settingsRef] = await db.select({ id: accountingSettings.id }).from(accountingSettings)
        .where(and(eq(accountingSettings.tenantId, tenantId), eq(accountingSettings.defaultCostCenterId, id)))
        .limit(1)
      if (settingsRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [journalEntryItemRef] = await db.select({ id: journalEntryItems.id }).from(journalEntryItems)
        .where(and(eq(journalEntryItems.tenantId, tenantId), eq(journalEntryItems.costCenterId, id)))
        .limit(1)
      if (journalEntryItemRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [budgetRef] = await db.select({ id: budgets.id }).from(budgets)
        .where(and(eq(budgets.tenantId, tenantId), eq(budgets.costCenterId, id)))
        .limit(1)
      if (budgetRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [paymentEntryDeductionRef] = await db.select({ id: paymentEntryDeductions.id }).from(paymentEntryDeductions)
        .where(and(eq(paymentEntryDeductions.tenantId, tenantId), eq(paymentEntryDeductions.costCenterId, id)))
        .limit(1)
      if (paymentEntryDeductionRef) {
        return NextResponse.json(
          { error: 'Cannot delete cost center because it is referenced by existing records' },
          { status: 400 }
        )
      }

      const [deleted] = await db.delete(costCenters)
        .where(eq(costCenters.id, id))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Cost center not found' }, { status: 404 })
      }

      logAndBroadcast(tenantId, 'cost-center', 'deleted', id)
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/cost-centers/[id]', error)
    return NextResponse.json({ error: 'Failed to delete cost center' }, { status: 500 })
  }
}
