import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import {
  taxTemplates,
  taxTemplateItems,
  tenants,
  accountingSettings,
  items,
  salesOrders,
  layaways,
  insuranceEstimates,
  purchases,
  purchaseOrders,
  supplierQuotations,
} from '@/lib/db/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateTaxTemplateSchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data

      const template = await db.query.taxTemplates.findFirst({
        where: eq(taxTemplates.id, id),
        with: {
          items: {
            with: {
              account: true,
            },
          },
        },
      })

      if (!template) {
        return NextResponse.json({ error: 'Tax template not found' }, { status: 404 })
      }

      return NextResponse.json(template)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/tax-templates/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch tax template' }, { status: 500 })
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
      const parsed = await validateBody(request, updateTaxTemplateSchema)
      if (!parsed.success) return parsed.response
      const body = parsed.data

      const existing = await tx.query.taxTemplates.findFirst({
        where: eq(taxTemplates.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Tax template not found' }, { status: 404 })
      }

      // Build update data - only include provided fields
      const updateData: Record<string, unknown> = {
        updatedAt: new Date(),
      }

      if (body.name !== undefined) updateData.name = body.name
      if (body.isActive !== undefined) updateData.isActive = body.isActive

      // Station 0189: lock tenants FOR KEY SHARE before mutating tax_templates
      // or taking lockTenantUsageForGL, matching company deletion (tenants
      // FOR UPDATE -> child tables -> tenant_usage).
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      const [updated] = await tx.update(taxTemplates)
        .set(updateData)
        .where(eq(taxTemplates.id, id))
        .returning()

      // If items are provided, replace all items
      if (body.items && Array.isArray(body.items)) {
        // Delete existing items
        // Station 0189: a template with no items that gains items carrying an
        // account locks the usage row (slot 12) before chart_of_accounts
        // (slot 13, KEY SHARE through the account foreign key).
        await lockTenantUsageForGL(tx, tenantId)
        await tx.delete(taxTemplateItems).where(eq(taxTemplateItems.taxTemplateId, id))

        // Insert new items
        for (const item of body.items) {
          if (!item.taxName || item.rate === undefined) continue

          await tx.insert(taxTemplateItems).values({
            tenantId,
            taxTemplateId: id,
            taxName: item.taxName,
            rate: String(Number(item.rate)),
            accountId: item.accountId || null,
            includedInPrice: item.includedInPrice ?? false,
          })
        }
      }

      logAndBroadcast(tenantId, 'tax-template', 'updated', id)
      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/tax-templates/[id]', error)
    return NextResponse.json({ error: 'Failed to update tax template' }, { status: 500 })
  }
}

const TAX_TEMPLATE_DETACH_BATCH_SIZE = 5000

class TaxTemplateNotFoundError extends Error {}
class TaxTemplateAssignedToItemsError extends Error {}
class TaxTemplateBusyError extends Error {}

export async function DELETE(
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

      const existing = await db.query.taxTemplates.findFirst({
        where: eq(taxTemplates.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Tax template not found' }, { status: 404 })
      }

      // Check if tax template is referenced anywhere
      // Check items table for tax_template_id references
      const [{ refCount: _refCount }] = await db
        .select({ refCount: sql<number>`count(*)::int` })
        .from(taxTemplateItems)
        .where(eq(taxTemplateItems.taxTemplateId, id))

      // Note: taxTemplateItems have onDelete: 'cascade', so they'll be auto-deleted.
      // The real concern is external references (e.g., sales, items using this template).
      // For now, we check if the template is referenced via a generic query on known tables.
      // Since tax templates are configuration objects, we allow deletion if no external
      // references exist. Items with cascade delete will be cleaned up automatically.

      // Fast-fail unlocked items check before touching any document row.
      const [earlyItemRef] = await db.select({ id: items.id }).from(items)
        .where(and(eq(items.tenantId, tenantId), eq(items.taxTemplateId, id)))
        .limit(1)
      if (earlyItemRef) {
        return NextResponse.json(
          { error: 'Cannot delete tax template that is assigned to items' },
          { status: 400 }
        )
      }

      // Station 0189: lock tenants FOR KEY SHARE before document tables,
      // accounting_settings, tax_templates, and tenant_usage (slot 12),
      // matching company deletion (tenants FOR UPDATE -> child tables ->
      // tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      // Station 0189 (Phase 1): clear the six ON DELETE SET NULL document
      // tables in strict repo lock order BEFORE locking accounting_settings,
      // tax_templates, or tenant_usage (slot 12), preserving the base contract
      // where document references are nulled instead of refusing deletion.
      // Because none of the six tables has a storage trigger on column changes
      // and nulling tax_template_id takes no FK lock on tax_templates, Phase 1
      // avoids reverse locks while any refusal below throws to roll back.
      const supplierQuotationRows = await db.select({ id: supplierQuotations.id }).from(supplierQuotations)
        .where(and(eq(supplierQuotations.tenantId, tenantId), eq(supplierQuotations.taxTemplateId, id)))
        .orderBy(supplierQuotations.id)
        .for('no key update')
      for (let i = 0; i < supplierQuotationRows.length; i += TAX_TEMPLATE_DETACH_BATCH_SIZE) {
        const batchIds = supplierQuotationRows.slice(i, i + TAX_TEMPLATE_DETACH_BATCH_SIZE).map((row) => row.id)
        await db.update(supplierQuotations)
          .set({ taxTemplateId: null })
          .where(and(
            eq(supplierQuotations.tenantId, tenantId),
            inArray(supplierQuotations.id, batchIds),
            eq(supplierQuotations.taxTemplateId, id),
          ))
      }

      const insuranceEstimateRows = await db.select({ id: insuranceEstimates.id }).from(insuranceEstimates)
        .where(and(eq(insuranceEstimates.tenantId, tenantId), eq(insuranceEstimates.taxTemplateId, id)))
        .orderBy(insuranceEstimates.id)
        .for('no key update')
      for (let i = 0; i < insuranceEstimateRows.length; i += TAX_TEMPLATE_DETACH_BATCH_SIZE) {
        const batchIds = insuranceEstimateRows.slice(i, i + TAX_TEMPLATE_DETACH_BATCH_SIZE).map((row) => row.id)
        await db.update(insuranceEstimates)
          .set({ taxTemplateId: null })
          .where(and(
            eq(insuranceEstimates.tenantId, tenantId),
            inArray(insuranceEstimates.id, batchIds),
            eq(insuranceEstimates.taxTemplateId, id),
          ))
      }

      const salesOrderRows = await db.select({ id: salesOrders.id }).from(salesOrders)
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.taxTemplateId, id)))
        .orderBy(salesOrders.id)
        .for('no key update')
      for (let i = 0; i < salesOrderRows.length; i += TAX_TEMPLATE_DETACH_BATCH_SIZE) {
        const batchIds = salesOrderRows.slice(i, i + TAX_TEMPLATE_DETACH_BATCH_SIZE).map((row) => row.id)
        await db.update(salesOrders)
          .set({ taxTemplateId: null })
          .where(and(
            eq(salesOrders.tenantId, tenantId),
            inArray(salesOrders.id, batchIds),
            eq(salesOrders.taxTemplateId, id),
          ))
      }

      const layawayRows = await db.select({ id: layaways.id }).from(layaways)
        .where(and(eq(layaways.tenantId, tenantId), eq(layaways.taxTemplateId, id)))
        .orderBy(layaways.id)
        .for('no key update')
      for (let i = 0; i < layawayRows.length; i += TAX_TEMPLATE_DETACH_BATCH_SIZE) {
        const batchIds = layawayRows.slice(i, i + TAX_TEMPLATE_DETACH_BATCH_SIZE).map((row) => row.id)
        await db.update(layaways)
          .set({ taxTemplateId: null })
          .where(and(
            eq(layaways.tenantId, tenantId),
            inArray(layaways.id, batchIds),
            eq(layaways.taxTemplateId, id),
          ))
      }

      const purchaseOrderRows = await db.select({ id: purchaseOrders.id }).from(purchaseOrders)
        .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.taxTemplateId, id)))
        .orderBy(purchaseOrders.id)
        .for('no key update')
      for (let i = 0; i < purchaseOrderRows.length; i += TAX_TEMPLATE_DETACH_BATCH_SIZE) {
        const batchIds = purchaseOrderRows.slice(i, i + TAX_TEMPLATE_DETACH_BATCH_SIZE).map((row) => row.id)
        await db.update(purchaseOrders)
          .set({ taxTemplateId: null })
          .where(and(
            eq(purchaseOrders.tenantId, tenantId),
            inArray(purchaseOrders.id, batchIds),
            eq(purchaseOrders.taxTemplateId, id),
          ))
      }

      const purchaseRows = await db.select({ id: purchases.id }).from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), eq(purchases.taxTemplateId, id)))
        .orderBy(
          sql`COALESCE(${purchases.returnAgainst}, ${purchases.id})`,
          sql`(${purchases.returnAgainst} IS NOT NULL)`,
          purchases.id,
        )
        .for('no key update')
      for (let i = 0; i < purchaseRows.length; i += TAX_TEMPLATE_DETACH_BATCH_SIZE) {
        const batchIds = purchaseRows.slice(i, i + TAX_TEMPLATE_DETACH_BATCH_SIZE).map((row) => row.id)
        await db.update(purchases)
          .set({ taxTemplateId: null })
          .where(and(
            eq(purchases.tenantId, tenantId),
            inArray(purchases.id, batchIds),
            eq(purchases.taxTemplateId, id),
          ))
      }

      // Station 0189 (Phase 2): global lock order in docs/pospay/LOCK_ORDER.md is
      // accounting_settings -> tax_templates -> tenant_usage (slot 12). The
      // settings row comes first: it names the template in its default tax
      // template columns (ON DELETE SET NULL), so the final statement would
      // otherwise reach it after the usage row.
      await db.select({ id: accountingSettings.id }).from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId))
        .for('update')
        .limit(1)

      const [lockedTemplate] = await db.select({ id: taxTemplates.id }).from(taxTemplates)
        .where(and(eq(taxTemplates.tenantId, tenantId), eq(taxTemplates.id, id)))
        .for('update')
        .limit(1)
      if (!lockedTemplate) {
        throw new TaxTemplateNotFoundError()
      }

      // Unlocked MVCC checks under tax_templates FOR UPDATE. Refusals throw so
      // withTenant rolls back Phase 1 atomically.
      const [itemRef] = await db.select({ id: items.id }).from(items)
        .where(and(eq(items.tenantId, tenantId), eq(items.taxTemplateId, id)))
        .limit(1)
      if (itemRef) {
        throw new TaxTemplateAssignedToItemsError()
      }

      const [supplierQuotationRef] = await db.select({ id: supplierQuotations.id }).from(supplierQuotations)
        .where(and(eq(supplierQuotations.tenantId, tenantId), eq(supplierQuotations.taxTemplateId, id)))
        .limit(1)
      if (supplierQuotationRef) {
        throw new TaxTemplateBusyError()
      }

      const [insuranceEstimateRef] = await db.select({ id: insuranceEstimates.id }).from(insuranceEstimates)
        .where(and(eq(insuranceEstimates.tenantId, tenantId), eq(insuranceEstimates.taxTemplateId, id)))
        .limit(1)
      if (insuranceEstimateRef) {
        throw new TaxTemplateBusyError()
      }

      const [salesOrderRef] = await db.select({ id: salesOrders.id }).from(salesOrders)
        .where(and(eq(salesOrders.tenantId, tenantId), eq(salesOrders.taxTemplateId, id)))
        .limit(1)
      if (salesOrderRef) {
        throw new TaxTemplateBusyError()
      }

      const [layawayRef] = await db.select({ id: layaways.id }).from(layaways)
        .where(and(eq(layaways.tenantId, tenantId), eq(layaways.taxTemplateId, id)))
        .limit(1)
      if (layawayRef) {
        throw new TaxTemplateBusyError()
      }

      const [purchaseOrderRef] = await db.select({ id: purchaseOrders.id }).from(purchaseOrders)
        .where(and(eq(purchaseOrders.tenantId, tenantId), eq(purchaseOrders.taxTemplateId, id)))
        .limit(1)
      if (purchaseOrderRef) {
        throw new TaxTemplateBusyError()
      }

      const [purchaseRef] = await db.select({ id: purchases.id }).from(purchases)
        .where(and(eq(purchases.tenantId, tenantId), eq(purchases.taxTemplateId, id)))
        .limit(1)
      if (purchaseRef) {
        throw new TaxTemplateBusyError()
      }

      await lockTenantUsageForGL(db, tenantId)

      // Delete template (items cascade-deleted)
      await db.delete(taxTemplates).where(eq(taxTemplates.id, id))

      logAndBroadcast(tenantId, 'tax-template', 'deleted', id)
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    if (error instanceof TaxTemplateNotFoundError) {
      return NextResponse.json({ error: 'Tax template not found' }, { status: 404 })
    }
    if (error instanceof TaxTemplateAssignedToItemsError) {
      return NextResponse.json(
        { error: 'Cannot delete tax template that is assigned to items' },
        { status: 400 }
      )
    }
    if (error instanceof TaxTemplateBusyError) {
      return NextResponse.json(
        { error: 'Tax template was referenced by a concurrent document. Please retry.', code: 'TAX_TEMPLATE_BUSY' },
        { status: 409 }
      )
    }
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/tax-templates/[id]', error)
    return NextResponse.json({ error: 'Failed to delete tax template' }, { status: 500 })
  }
}
