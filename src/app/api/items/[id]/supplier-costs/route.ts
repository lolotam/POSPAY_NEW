import { lastPurchaseLines } from '@/lib/uom/purchase'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { itemSupplierCosts, suppliers, purchases } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'

// GET supplier costs for a specific item
// Optional query param: ?supplierId=xxx to filter to a single supplier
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

    // QA-022/035: the costs of an item name the supplier, the last cost and
    // the purchase behind it. The item form of a stock manager reads them, so
    // one of the two permissions is enough; a cashier, a technician and a POS
    // user hold neither.
    const customRoleId = (session.user as Record<string, unknown>).customRoleId as string | undefined
    const canRead =
      hasPermission(session.user.role, 'managePurchases', session.user.tenantId, customRoleId) ||
      hasPermission(session.user.role, 'manageItems', session.user.tenantId, customRoleId)
    if (!canRead) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const supplierId = searchParams.get('supplierId')

    return await withTenant(session, async (db) => {
      // Station 1.9b, Codex final review P0 #4: the totals of a cost row are
      // the purchases of every branch of the company, so the summary is a
      // company screen and a branch-limited person is refused before any read
      // (B7).
      requireCompanyScreen(scopeOf(session))

      const conditions = [eq(itemSupplierCosts.tenantId, session.user.tenantId), eq(itemSupplierCosts.itemId, id)]

      if (supplierId) {
        conditions.push(eq(itemSupplierCosts.supplierId, supplierId))
      }

      const costs = await db
        .select({
          id: itemSupplierCosts.id,
          itemId: itemSupplierCosts.itemId,
          supplierId: itemSupplierCosts.supplierId,
          supplierName: suppliers.name,
          lastCostPrice: itemSupplierCosts.lastCostPrice,
          lastPurchaseDate: itemSupplierCosts.lastPurchaseDate,
          lastPurchaseId: itemSupplierCosts.lastPurchaseId,
          lastPurchaseNo: purchases.purchaseNo,
          totalPurchasedQty: itemSupplierCosts.totalPurchasedQty,
          supplierPartNumber: itemSupplierCosts.supplierPartNumber,
          updatedAt: itemSupplierCosts.updatedAt,
        })
        .from(itemSupplierCosts)
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(itemSupplierCosts.supplierId, suppliers.id)))
        .leftJoin(purchases, and(eq(purchases.tenantId, session.user.tenantId), eq(itemSupplierCosts.lastPurchaseId, purchases.id)))
        .where(and(...conditions))
        .orderBy(suppliers.name)

      return NextResponse.json(await lastPurchaseLines(db, session.user.tenantId, costs))
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/items/[id]/supplier-costs', error)
    return NextResponse.json({ error: 'Failed to fetch supplier costs' }, { status: 500 })
  }
}
