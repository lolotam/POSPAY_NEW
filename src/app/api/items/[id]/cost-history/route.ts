import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { itemCostHistory, purchaseItems, purchaseOrderItems, purchaseReceiptItems, suppliers, users } from '@/lib/db/schema'
import { and, eq, desc, sql } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { z } from 'zod'

const searchParamsSchema = z.object({
  page: z.coerce.number().min(1).default(1),
  pageSize: z.coerce.number().min(1).max(100).default(10),
})

// GET cost change history for a specific item (paginated)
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

    // QA-022/035: the history carries the supplier, the purchase price and the
    // number of the purchase invoice. The item form of a stock manager reads
    // it, so one of the two permissions is enough.
    const customRoleId = (session.user as Record<string, unknown>).customRoleId as string | undefined
    const canRead =
      hasPermission(session.user.role, 'managePurchases', session.user.tenantId, customRoleId) ||
      hasPermission(session.user.role, 'manageItems', session.user.tenantId, customRoleId)
    if (!canRead) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
    }

    const qsParsed = validateSearchParams(request, searchParamsSchema)
    if (!qsParsed.success) return qsParsed.response
    const { page, pageSize } = qsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, review round 2 (finding 4): the cost history is a screen
      // with no branch dimension. Every row carries the number of the purchase
      // invoice behind it, the supplier, the purchased quantity and price, and
      // the stock of the whole company before and after the movement. There is
      // no branch or warehouse column to filter on, so a scoped person is
      // refused before any read (B7).
      requireCompanyScreen(scopeOf(session))

      const whereCondition = and(eq(itemCostHistory.tenantId, session.user.tenantId), eq(itemCostHistory.itemId, id))

      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(itemCostHistory)
        .where(whereCondition)

      const total = countResult?.count ?? 0
      const totalPages = Math.ceil(total / pageSize)

      const history = await db
        .select({
          id: itemCostHistory.id,
          itemId: itemCostHistory.itemId,
          supplierId: itemCostHistory.supplierId,
          supplierName: suppliers.name,
          source: itemCostHistory.source,
          previousCostPrice: itemCostHistory.previousCostPrice,
          newCostPrice: itemCostHistory.newCostPrice,
          purchaseItemId: itemCostHistory.purchaseItemId,
          purchaseReceiptItemId: itemCostHistory.purchaseReceiptItemId,
          commercialQuantity: sql<string | null>`coalesce(${purchaseItems.quantity}, ${purchaseReceiptItems.quantityAccepted})`,
          commercialUnitPrice: sql<string | null>`coalesce(${purchaseItems.unitPrice}, ${purchaseReceiptItems.unitPrice})`,
          commercialUnit: sql<string | null>`coalesce(${purchaseItems.unitCode}, ${purchaseReceiptItems.unitCode})`,
          conversionFactor: sql<string | null>`coalesce(${purchaseItems.conversionFactor}, ${purchaseReceiptItems.conversionFactor})`,
          orderedUnitPrice: purchaseOrderItems.unitPrice,
          orderedUnit: purchaseOrderItems.unitCode,
          commercialValue: itemCostHistory.commercialValue,
          purchasePrice: itemCostHistory.purchasePrice,
          quantity: itemCostHistory.quantity,
          stockBefore: itemCostHistory.stockBefore,
          stockAfter: itemCostHistory.stockAfter,
          referenceId: itemCostHistory.referenceId,
          referenceNo: itemCostHistory.referenceNo,
          notes: itemCostHistory.notes,
          createdBy: itemCostHistory.createdBy,
          createdByName: users.fullName,
          createdAt: itemCostHistory.createdAt,
        })
        .from(itemCostHistory)
        .leftJoin(purchaseItems, and(eq(purchaseItems.tenantId, session.user.tenantId),
          eq(purchaseItems.id, itemCostHistory.purchaseItemId), eq(purchaseItems.itemId, itemCostHistory.itemId)))
        .leftJoin(purchaseReceiptItems, and(eq(purchaseReceiptItems.tenantId, session.user.tenantId),
          eq(purchaseReceiptItems.id, itemCostHistory.purchaseReceiptItemId), eq(purchaseReceiptItems.itemId, itemCostHistory.itemId)))
        .leftJoin(purchaseOrderItems, and(eq(purchaseOrderItems.tenantId, session.user.tenantId),
          eq(purchaseOrderItems.id, purchaseReceiptItems.purchaseOrderItemId)))
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(itemCostHistory.supplierId, suppliers.id)))
        .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(itemCostHistory.createdBy, users.id)))
        .where(whereCondition)
        .orderBy(desc(itemCostHistory.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return NextResponse.json({
        data: history,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b, B14: the refusal of a company-only screen is mapped first.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/items/[id]/cost-history', error)
    return NextResponse.json({ error: 'Failed to fetch cost history' }, { status: 500 })
  }
}
