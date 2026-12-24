import { selections, parents, purchaseBody, uomErrorResponse, purchaseTransaction } from '@/lib/uom/purchase'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { supplierQuotations, supplierQuotationItems } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addQuotationItemSchema } from '@/lib/validation/schemas/purchases'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { addMoney, mulMoney, roundMoney, sumMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await purchaseTransaction(async (session, tx, client, afterCommit) => {
      // Station 1.9b, disposition C: this screen has no branch dimension, so it
      // is reserved for company-wide users (OD-3). The check runs before any
      // read and before any cache lookup (B7).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { error: paramsParsed.response }
      const { id } = paramsParsed.data

      const parsed = await validateBody(request, addQuotationItemSchema, purchaseBody)
      if (!parsed.success) return { error: parsed.response }
      const body = parsed.data

      const permError = requirePermission(session, 'managePurchases')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
    if (quotaError) return { error: quotaError }

    const currency = await getTenantCurrency(tx, session.user.tenantId)

    const [quotation] = await tx.select()
      .from(supplierQuotations)
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))
      .for('update')

    if (!quotation) return { error: NextResponse.json({ error: 'Quotation not found' }, { status: 404 }) }
    if (quotation.status !== 'draft' && quotation.status !== 'received') {
      return { error: NextResponse.json({ error: 'Can only modify items on draft or received quotations' }, { status: 400 }) }
    }

    await parents(tx, session.user.tenantId, session.user.id, quotation.supplierId)
    const snapshots = await selections(tx, client, session.user.tenantId, body, [body])
    const unitPriceText = toAmountText(body.unitPrice || 0)
    const itemTotal = mulMoney(unitPriceText, body.quantity || 0, currency)
    const itemTax = roundMoney(toAmountText(body.tax || 0), currency)

    const [item] = await tx.insert(supplierQuotationItems).values({
      tenantId: session.user.tenantId,
      quotationId: id,
      itemId: body.itemId || null,
      itemName: body.itemName,
      quantity: body.quantity.toString(),
      ...snapshots[0],
      unitPrice: toDbAmount(unitPriceText, currency, { integerDigits: 11 }),
      tax: toDbAmount(itemTax, currency, { integerDigits: 11 }),
      total: toDbAmount(addMoney(itemTotal, itemTax, currency), currency, { integerDigits: 11 }),
      deliveryDays: body.deliveryDays || null,
      notes: body.notes || null,
    }).returning()

    // Recalculate totals
    const allItems = await tx
      .select({
        quantity: supplierQuotationItems.quantity,
        unitPrice: supplierQuotationItems.unitPrice,
        tax: supplierQuotationItems.tax,
        total: supplierQuotationItems.total,
      })
      .from(supplierQuotationItems)
      .where(and(eq(supplierQuotationItems.tenantId, session.user.tenantId), eq(supplierQuotationItems.quotationId, id)))

    const subtotal = sumMoney(allItems.map((i) => mulMoney(i.unitPrice, i.quantity, currency)), currency)
    const taxAmount = sumMoney(allItems.map((i) => i.tax), currency)
    const total = sumMoney(allItems.map((i) => i.total), currency)

    await tx.update(supplierQuotations)
      .set({
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
        total: toDbAmount(total, currency, { integerDigits: 11 }),
        updatedAt: new Date(),
      })
      .where(and(eq(supplierQuotations.tenantId, session.user.tenantId), eq(supplierQuotations.id, id)))

    afterCommit(() => logAndBroadcast(session.user.tenantId, 'supplier-quotation', 'updated', id))
    return { data: item }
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
    throw error
  }
}
