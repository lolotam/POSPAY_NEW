import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { purchaseRequisitions, purchaseRequisitionItems, users } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, asc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { purchaseRequisitionsListSchema, createPurchaseRequisitionSchema } from '@/lib/validation/schemas/purchases'
import { mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, purchaseRequisitionsListSchema)
      if (!parsed.success) return parsed.response
      const { page, pageSize, search, all, status, sortBy, sortOrder: sortOrderParam } = parsed.data

      const conditions: ReturnType<typeof eq>[] = []

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(purchaseRequisitions.requisitionNo, `%${escaped}%`),
            ilike(purchaseRequisitions.purpose, `%${escaped}%`),
            ilike(purchaseRequisitions.department, `%${escaped}%`)
          )!
        )
      }

      if (status) {
        conditions.push(eq(purchaseRequisitions.status, status))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const sortFn = sortOrderParam === 'asc' ? asc : desc
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sortFieldMap: Record<string, any> = {
        createdAt: purchaseRequisitions.createdAt,
        requisitionNo: purchaseRequisitions.requisitionNo,
        status: purchaseRequisitions.status,
        estimatedTotal: purchaseRequisitions.estimatedTotal,
        requiredByDate: purchaseRequisitions.requiredByDate,
      }
      const orderByField = sortFieldMap[sortBy] || purchaseRequisitions.createdAt
      const orderByClause = sortFn(orderByField)

      if (all) {
        const data = await db
          .select({
            id: purchaseRequisitions.id,
            requisitionNo: purchaseRequisitions.requisitionNo,
            status: purchaseRequisitions.status,
            estimatedTotal: purchaseRequisitions.estimatedTotal,
          })
          .from(purchaseRequisitions)
          .where(whereClause)
          .orderBy(orderByClause)

        return data
      }

      const offset = (page - 1) * pageSize

      const [countResult] = await db
        .select({ count: sql<number>`count(*)` })
        .from(purchaseRequisitions)
        .leftJoin(users, eq(purchaseRequisitions.requestedBy, users.id))
        .where(whereClause)

      const total = Number(countResult.count)
      const totalPages = Math.ceil(total / pageSize)

      const data = await db
        .select({
          id: purchaseRequisitions.id,
          requisitionNo: purchaseRequisitions.requisitionNo,
          status: purchaseRequisitions.status,
          requestedBy: purchaseRequisitions.requestedBy,
          requestedByName: users.fullName,
          department: purchaseRequisitions.department,
          requiredByDate: purchaseRequisitions.requiredByDate,
          purpose: purchaseRequisitions.purpose,
          estimatedTotal: purchaseRequisitions.estimatedTotal,
          createdAt: purchaseRequisitions.createdAt,
          updatedAt: purchaseRequisitions.updatedAt,
        })
        .from(purchaseRequisitions)
        .leftJoin(users, eq(purchaseRequisitions.requestedBy, users.id))
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(pageSize)
        .offset(offset)

      return {
        data,
        pagination: { page, pageSize, total, totalPages },
      }
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (result instanceof NextResponse) return result
    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    console.error('Error fetching purchase requisitions:', error)
    return NextResponse.json({ error: 'Failed to fetch purchase requisitions' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, createPurchaseRequisitionSchema)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'createRequisitions')
      if (permError) return { error: permError }

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
      if (quotaError) return { error: quotaError }

      const currency = await getTenantCurrency(tx, session.user.tenantId)
      const itemTotals = (body.items || []).map((item) =>
        mulMoney(toAmountText(item.estimatedUnitPrice || 0), item.quantity || 0, currency),
      )
      const estimatedTotal = sumMoney(itemTotals, currency)

      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const requisitionNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.purchaseRequisition, `PR-${dateStr}-`)

      const [requisition] = await tx.insert(purchaseRequisitions).values({
        tenantId: session.user.tenantId,
        requisitionNo,
        requestedBy: session.user.id,
        department: body.department || null,
        costCenterId: body.costCenterId || null,
        requiredByDate: body.requiredByDate || null,
        purpose: body.purpose || null,
        notes: body.notes || null,
        estimatedTotal: toDbAmount(estimatedTotal, currency, { integerDigits: 11 }),
      }).returning()

      if (body.items?.length) {
        await tx.insert(purchaseRequisitionItems).values(
          body.items.map((item, idx) => ({
            tenantId: session.user.tenantId,
            requisitionId: requisition.id,
            itemId: item.itemId || null,
            itemName: item.itemName,
            quantity: item.quantity.toString(),
            estimatedUnitPrice: toDbAmount(toAmountText(item.estimatedUnitPrice || 0), currency, { integerDigits: 11 }),
            estimatedTotal: toDbAmount(itemTotals[idx], currency, { integerDigits: 11 }),
            preferredSupplierId: item.preferredSupplierId || null,
            warehouseId: item.warehouseId || null,
            notes: item.notes || null,
          }))
        )
      }

      logAndBroadcast(session.user.tenantId, 'purchase-requisition', 'created', requisition.id)
      return { data: requisition }
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if ('error' in result) return result.error
    return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    console.error('Error creating purchase requisition:', error)
    return NextResponse.json({ error: 'Failed to create purchase requisition' }, { status: 500 })
  }
}
