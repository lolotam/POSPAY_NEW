import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentTerms } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePaymentTermSchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const [term] = await db.select().from(paymentTerms).where(eq(paymentTerms.id, id))
    if (!term) return NextResponse.json({ error: 'Payment term not found' }, { status: 404 })
    return NextResponse.json(term)
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const parsed = await validateBody(request, updatePaymentTermSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data
    const updateData: Record<string, unknown> = {}

    if (body.name !== undefined) updateData.name = body.name
    if (body.invoicePortion !== undefined) updateData.invoicePortion = String(body.invoicePortion)
    if (body.dueDateBasedOn !== undefined) updateData.dueDateBasedOn = body.dueDateBasedOn
    if (body.creditDays !== undefined) updateData.creditDays = body.creditDays
    if (body.discountType !== undefined) updateData.discountType = body.discountType || null
    if (body.discount !== undefined) {
      // The discount is a percentage or a money amount; `discountType` says which.
      // Only the money one is rounded at the currency's decimals.
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const discountType = body.discountType !== undefined ? body.discountType : undefined
      if (body.discount === null || body.discount === '') {
        updateData.discount = null
      } else if (discountType === 'fixed') {
        const parsedDiscount = readMoneyAmount(body.discount, currency)
        if (parsedDiscount === null) {
          return NextResponse.json({
            error: 'The discount must have at most the decimals of the currency',
          }, { status: 400 })
        }
        updateData.discount = toDbAmount(parsedDiscount, currency, { integerDigits: 11 })
      } else {
        updateData.discount = body.discount
      }
    }
    if (body.discountValidityDays !== undefined) updateData.discountValidityDays = body.discountValidityDays || null
    if (body.description !== undefined) updateData.description = body.description || null
    if (body.isActive !== undefined) updateData.isActive = body.isActive

    const [updated] = await db.update(paymentTerms).set(updateData).where(eq(paymentTerms.id, id)).returning()
    if (!updated) return NextResponse.json({ error: 'Payment term not found' }, { status: 404 })

    logAndBroadcast(session.user.tenantId, 'payment-term', 'updated', id)
    return NextResponse.json(updated)
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const [deleted] = await db.delete(paymentTerms).where(eq(paymentTerms.id, id)).returning()
    if (!deleted) return NextResponse.json({ error: 'Payment term not found' }, { status: 404 })

    logAndBroadcast(session.user.tenantId, 'payment-term', 'deleted', id)
    return NextResponse.json({ success: true })
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
