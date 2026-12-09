import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { itemSupplierCosts, items, purchases } from '@/lib/db/schema'
import { eq, and, sql, desc, ilike, inArray, or } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { z } from 'zod'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, scopeOf } from '@/lib/branches/scope'

const searchParamsSchema = z.object({
  page: z.coerce.number().min(1).default(1),
  pageSize: z.coerce.number().min(1).max(100).default(10),
  search: z.string().optional(),
})

// GET items supplied by this supplier with costs (paginated)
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
    const { id: supplierId } = paramsParsed.data

    const qsParsed = validateSearchParams(request, searchParamsSchema)
    if (!qsParsed.success) return qsParsed.response
    const { page, pageSize, search } = qsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition F: a cost row carries no branch of its own,
      // so it is filtered by the branch of the invoice it comes from. The
      // count carries the same filter as the rows (B10).
      const scope = scopeOf(session)
      const purchaseScope = branchFilter(scope, purchases.branchId)

      const conditions = [eq(itemSupplierCosts.supplierId, supplierId)]
      if (purchaseScope) {
        const visiblePurchases = await db
          .select({ id: purchases.id })
          .from(purchases)
          .where(purchaseScope)
        conditions.push(inArray(itemSupplierCosts.lastPurchaseId, visiblePurchases.map(row => row.id)))
      }
      if (search) {
        conditions.push(or(ilike(items.name, `%${search}%`), ilike(items.sku, `%${search}%`))!)
      }

      const whereClause = and(...conditions)

      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(itemSupplierCosts)
        .innerJoin(items, eq(itemSupplierCosts.itemId, items.id))
        .where(whereClause)

      const total = countResult?.count ?? 0
      const totalPages = Math.ceil(total / pageSize)

      const data = await db
        .select({
          id: itemSupplierCosts.id,
          itemId: itemSupplierCosts.itemId,
          itemName: items.name,
          itemSku: items.sku,
          lastCostPrice: itemSupplierCosts.lastCostPrice,
          totalPurchasedQty: itemSupplierCosts.totalPurchasedQty,
          lastPurchaseDate: itemSupplierCosts.lastPurchaseDate,
          lastPurchaseId: itemSupplierCosts.lastPurchaseId,
          lastPurchaseNo: purchases.purchaseNo,
          supplierPartNumber: itemSupplierCosts.supplierPartNumber,
          updatedAt: itemSupplierCosts.updatedAt,
        })
        .from(itemSupplierCosts)
        .innerJoin(items, eq(itemSupplierCosts.itemId, items.id))
        .leftJoin(purchases, eq(itemSupplierCosts.lastPurchaseId, purchases.id))
        .where(whereClause)
        .orderBy(desc(itemSupplierCosts.updatedAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return NextResponse.json({
        data,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/suppliers/[id]/item-costs', error)
    return NextResponse.json({ error: 'Failed to fetch supplier item costs' }, { status: 500 })
  }
}
