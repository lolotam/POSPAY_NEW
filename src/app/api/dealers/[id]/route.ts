import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { dealers } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { updateDealerSchema } from '@/lib/validation/schemas/dealership'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (PM decision 2026-12-10, appendix A): the
      // dealers screen is company-only, so a scoped person is refused before
      // the id is looked up.
      requireCompanyScreen(scopeOf(session))

      const [record] = await db
        .select()
        .from(dealers)
        .where(eq(dealers.id, id))
      if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      return NextResponse.json(record)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('GET /api/dealers/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch dealer' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const permError = requirePermission(session, 'manageDealers')
    if (permError) return permError
    // Station 1.9b, disposition C (PM decision 2026-12-10, appendix A): the
    // dealers screen is company-only, so a scoped person is refused before the
    // params are validated and before the body is read.
    await withTenant(session, async () => {
      requireCompanyScreen(scopeOf(session))
    })
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateDealerSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of the credit limit.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      const updateData: Record<string, unknown> = { updatedAt: new Date() }
      const fields = ['name', 'code', 'type', 'contactPerson', 'email', 'phone', 'address',
        'warehouseId', 'territory', 'status', 'contractStartDate', 'contractEndDate', 'notes'] as const
      for (const f of fields) { if ((body as Record<string, unknown>)[f] !== undefined) updateData[f] = (body as Record<string, unknown>)[f] || null }
      if (body.commissionRate !== undefined) updateData.commissionRate = body.commissionRate != null ? String(body.commissionRate) : null
      if (body.creditLimit !== undefined) {
        // The currency is known now, so the credit limit is checked against it.
        if (body.creditLimit == null) {
          updateData.creditLimit = null
        } else {
          const parsed = parseMoneyInput(toAmountText(body.creditLimit), currency)
          if (!parsed.ok) {
            return NextResponse.json(
              { error: `Credit limit is not valid for ${currency}: ${parsed.reason}` },
              { status: 400 },
            )
          }
          updateData.creditLimit = toDbAmount(parsed.value, currency, { integerDigits: 13 })
        }
      }
      if (body.paymentTermDays !== undefined) updateData.paymentTermDays = body.paymentTermDays
      if (body.isActive !== undefined) updateData.isActive = body.isActive

      const [updated] = await db.update(dealers).set(updateData).where(eq(dealers.id, id)).returning()
      if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 })

      logAndBroadcast(session.user.tenantId, 'dealer', 'updated', id, {
        userId: session.user.id,
        description: `Updated dealer ${updated.name}`,
      })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('PUT /api/dealers/[id]', error)
    // A credit limit that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to update dealer' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const permError = requirePermission(session, 'manageDealers')
    if (permError) return permError
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition C (PM decision 2026-12-10, appendix A): the
      // dealers screen is company-only, so a scoped person is refused before
      // the id is looked up.
      requireCompanyScreen(scopeOf(session))

      const [record] = await db
        .select({ id: dealers.id, name: dealers.name })
        .from(dealers)
        .where(eq(dealers.id, id))
      if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })

      // Soft delete - deactivate instead of hard delete
      const [updated] = await db.update(dealers)
        .set({ isActive: false, status: 'inactive', updatedAt: new Date() })
        .where(eq(dealers.id, id))
        .returning()

      logAndBroadcast(session.user.tenantId, 'dealer', 'deleted', id, {
        userId: session.user.id,
        description: `Deactivated dealer ${record.name}`,
      })

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('DELETE /api/dealers/[id]', error)
    return NextResponse.json({ error: 'Failed to delete dealer' }, { status: 500 })
  }
}
