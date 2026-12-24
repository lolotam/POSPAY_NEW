import { lastPurchaseLines } from '@/lib/uom/purchase'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { itemSupplierCosts, items, purchases } from '@/lib/db/schema'
import { eq, and, sql, desc, ilike, or } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams, validateSearchParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { z } from 'zod'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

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

    // QA-022/035: the costs of a supplier are a purchasing read, like the
    // balance history and the performance of the same supplier.
    const permError = requirePermission(session, 'managePurchases')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: supplierId } = paramsParsed.data

    const qsParsed = validateSearchParams(request, searchParamsSchema)
    if (!qsParsed.success) return qsParsed.response
    const { page, pageSize, search } = qsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, Codex final review P0 #4: the totals of a cost row are
      // the purchases of every branch of the company, so the summary is a
      // company screen and a branch-limited person is refused before any read
      // (B7).
      requireCompanyScreen(scopeOf(session))

      const conditions = [eq(itemSupplierCosts.tenantId, session.user.tenantId), eq(itemSupplierCosts.supplierId, supplierId)]
      if (search) {
        conditions.push(or(ilike(items.name, `%${search}%`), ilike(items.sku, `%${search}%`))!)
      }

      const whereClause = and(...conditions)

      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(itemSupplierCosts)
        .innerJoin(items, and(eq(items.tenantId, session.user.tenantId), eq(itemSupplierCosts.itemId, items.id)))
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
        .innerJoin(items, and(eq(items.tenantId, session.user.tenantId), eq(itemSupplierCosts.itemId, items.id)))
        .leftJoin(purchases, and(eq(purchases.tenantId, session.user.tenantId), eq(itemSupplierCosts.lastPurchaseId, purchases.id)))
        .where(whereClause)
        .orderBy(desc(itemSupplierCosts.updatedAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize)

      return NextResponse.json({
        data: await lastPurchaseLines(db, session.user.tenantId, data.map(row => ({ ...row, supplierId }))),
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
