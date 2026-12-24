import { assertAmount } from '@/lib/uom/cost'
import { selections, draftTax, parents, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { supplierQuotations, supplierQuotationItems, suppliers, users, purchaseRequisitions } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, asc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { requirePermission } from '@/lib/auth/roles'
import { requireQuota } from '@/lib/db/storage-quota'
import { addMoney, mulMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { supplierQuotationsListSchema, createSupplierQuotationSchema } from '@/lib/validation/schemas/purchases'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // QA-022/035: the quotations carry the prices of the suppliers, so they
      // are a purchasing read like the comparison and the writes of the family.
      // This handler answers a refusal of its own with a NextResponse, so the
      // permission refusal is returned as one.
      const permError = requirePermission(session, 'managePurchases')
      if (permError) return permError

      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, supplierQuotationsListSchema)
      if (!parsed.success) return parsed.response
      const { page, pageSize, search, all, status, supplierId, sortBy, sortOrder: sortOrderParam } = parsed.data

      const conditions: ReturnType<typeof eq>[] = [eq(supplierQuotations.tenantId, session.user.tenantId)]

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(supplierQuotations.quotationNo, `%${escaped}%`),
            ilike(suppliers.name, `%${escaped}%`),
            ilike(supplierQuotations.supplierReference, `%${escaped}%`)
          )!
        )
      }

      if (status) {
        conditions.push(eq(supplierQuotations.status, status))
      }

      if (supplierId) {
        conditions.push(eq(supplierQuotations.supplierId, supplierId))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      const sortFn = sortOrderParam === 'asc' ? asc : desc
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sortFieldMap: Record<string, any> = {
        createdAt: supplierQuotations.createdAt,
        quotationNo: supplierQuotations.quotationNo,
        status: supplierQuotations.status,
        total: supplierQuotations.total,
        supplierName: suppliers.name,
      }
      const orderByField = sortFieldMap[sortBy] || supplierQuotations.createdAt
      const orderByClause = sortFn(orderByField)

      if (all) {
        const data = await db
          .select({
            id: supplierQuotations.id,
            quotationNo: supplierQuotations.quotationNo,
            supplierName: suppliers.name,
            status: supplierQuotations.status,
            total: supplierQuotations.total,
          })
          .from(supplierQuotations)
          .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(supplierQuotations.supplierId, suppliers.id)))
          .where(whereClause)
          .orderBy(orderByClause)

        return data
      }

      const offset = (page - 1) * pageSize

      const [countResult] = await db
        .select({ count: sql<number>`count(*)` })
        .from(supplierQuotations)
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(supplierQuotations.supplierId, suppliers.id)))
        .where(whereClause)

      const total = Number(countResult.count)
      const totalPages = Math.ceil(total / pageSize)

      const data = await db
        .select({
          id: supplierQuotations.id,
          quotationNo: supplierQuotations.quotationNo,
          supplierId: supplierQuotations.supplierId,
          supplierName: suppliers.name,
          requisitionId: supplierQuotations.requisitionId,
          status: supplierQuotations.status,
          validUntil: supplierQuotations.validUntil,
          deliveryDays: supplierQuotations.deliveryDays,
          subtotal: supplierQuotations.subtotal,
          taxAmount: supplierQuotations.taxAmount,
          total: supplierQuotations.total,
          supplierReference: supplierQuotations.supplierReference,
          createdByName: users.fullName,
          createdAt: supplierQuotations.createdAt,
        })
        .from(supplierQuotations)
        .leftJoin(suppliers, and(eq(suppliers.tenantId, session.user.tenantId), eq(supplierQuotations.supplierId, suppliers.id)))
        .leftJoin(users, and(eq(users.tenantId, session.user.tenantId), eq(supplierQuotations.createdBy, users.id)))
        .where(whereClause)
        .orderBy(orderByClause)
        .limit(pageSize)
        .offset(offset)

      return { data, pagination: { page, pageSize, total, totalPages } }
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (result instanceof NextResponse) return result
    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    console.error('Error fetching supplier quotations:', error)
    return NextResponse.json({ error: 'Failed to fetch supplier quotations' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const result = await purchaseTransaction(async (session, tx, client, afterCommit) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const parsed = await validateBody(request, createSupplierQuotationSchema, purchaseBody)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'managePurchases')
      if (permError) return { error: permError }

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
      if (quotaError) return { error: quotaError }

      if (body.requisitionId) {
        const [source] = await tx.select().from(purchaseRequisitions).where(and(
          eq(purchaseRequisitions.tenantId, session.user.tenantId), eq(purchaseRequisitions.id, body.requisitionId)))
        if (!source) return { error: NextResponse.json({ error: 'Invalid requisition', code: 'UOM_REFERENCE_INVALID' }, { status: 400 }) }
      }
      await parents(tx, session.user.tenantId, session.user.id, body.supplierId)
      // The currency of the tenant decides the decimals of every amount below.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const quotationNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.supplierQuotation, `SQ-${dateStr}-`)
      const snapshots = await selections(tx, client, session.user.tenantId, body, body.items ?? [])
      const itemTotals: string[] = []
      let taxAmount = '0'
      for (const item of body.items ?? []) {
        itemTotals.push(mulMoney(item.unitPrice ?? 0, item.quantity ?? 0, currency))
        taxAmount = addMoney(taxAmount, moneyText(item.tax ?? 0, currency), currency)
      }
      const subtotal = sumMoney(itemTotals, currency)

      const [quotation] = await tx.insert(supplierQuotations).values({
        tenantId: session.user.tenantId,
        quotationNo,
        supplierId: body.supplierId,
        requisitionId: body.requisitionId || null,
        validUntil: body.validUntil || null,
        deliveryDays: body.deliveryDays || null,
        paymentTerms: body.paymentTerms || null,
        supplierReference: body.supplierReference || null,
        notes: body.notes || null,
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
        total: toDbAmount(addMoney(subtotal, taxAmount, currency), currency, { integerDigits: 11 }),
        createdBy: session.user.id,
      }).returning()

      if (body.items?.length) {
        await tx.insert(supplierQuotationItems).values(
          body.items.map((item, index) => {
            const itemTax = moneyText(item.tax ?? 0, currency)
            return {
              tenantId: session.user.tenantId,
              quotationId: quotation.id,
              itemId: item.itemId || null,
              itemName: item.itemName,
              quantity: item.quantity.toString(), // A quantity is not money
              ...snapshots[index],
              unitPrice: toDbAmount(item.unitPrice ?? 0, currency, { integerDigits: 11 }),
              tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
              total: toDbAmount(addMoney(itemTotals[index], itemTax, currency), currency, { integerDigits: 11 }),
              deliveryDays: item.deliveryDays || null,
              notes: item.notes || null,
            }
          })
        )

        // Dual mode: try template-based tax recalculation
        const lineItems = body.items.map((item, index) => ({
          itemId: item.itemId || null,
          lineTotal: itemTotals[index],
        }))
        const taxResult = await draftTax(tx, session.user.tenantId, lineItems, body.items)

        if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
          // Template configured — override with computed values
          await tx.update(supplierQuotations)
            .set({
              subtotal: toDbAmount(taxResult.subtotal, currency, { integerDigits: 11 }),
              taxAmount: toDbAmount(taxResult.totalTax, currency, { integerDigits: 11 }),
              taxBreakdown: taxResult.taxBreakdown,
              total: toDbAmount(taxResult.total, currency, { integerDigits: 11 }),
              updatedAt: new Date(),
            })
            .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, quotation.id)))
        }
      }

      assertAmount(body.total, (await tx.select().from(supplierQuotations).where(and(eq(supplierQuotations.id, quotation.id), eq(supplierQuotations.tenantId, session.user.tenantId))))[0].total, currency)
      afterCommit(() => logAndBroadcast(session.user.tenantId, 'supplier-quotation', 'created', quotation.id))
      return { data: quotation }
    })

    if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if ('error' in result) return result.error
    return NextResponse.json(result.data, { status: 201 })
  } catch (error) {
    const uom = uomErrorResponse(error)
    if (uom) return uom
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    console.error('Error creating supplier quotation:', error)
    return NextResponse.json({ error: 'Failed to create supplier quotation' }, { status: 500 })
  }
}
