import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { dealers, warehouses } from '@/lib/db/schema'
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
import { requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'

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
      const [record] = await db
        .select({ dealer: dealers, branchId: warehouses.branchId })
        .from(dealers)
        .leftJoin(warehouses, eq(dealers.warehouseId, warehouses.id))
        .where(eq(dealers.id, id))
      if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      // Station 1.9b, disposition W: a dealer belongs to the branch of its
      // warehouse. A dealer of a warehouse outside the scope of the person
      // answers like a dealer that does not exist.
      if (!visibleRow(scopeOf(session), { branchId: record.branchId })) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
      }
      return NextResponse.json(record.dealer)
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
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateDealerSchema)
    if (!parsed.success) return parsed.response
    const body = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b, disposition W: a dealer belongs to the branch of its
      // warehouse, so the branch of the warehouse of the dealer and the branch
      // of the warehouse it is moved to have to be inside the scope of the
      // person before the dealer is written. A dealer without a warehouse
      // belongs to no branch (B1a): only a company-wide person may write one.
      const scope = scopeOf(session)
      const [current] = await db
        .select({ branchId: warehouses.branchId })
        .from(dealers)
        .leftJoin(warehouses, eq(dealers.warehouseId, warehouses.id))
        .where(eq(dealers.id, id))
      if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      requireBranchAccess(scope, current.branchId)
      if (body.warehouseId !== undefined) {
        let targetBranchId: string | null = null
        if (body.warehouseId) {
          const [target] = await db
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(eq(warehouses.id, body.warehouseId))
            .limit(1)
          targetBranchId = target?.branchId ?? null
        }
        requireBranchAccess(scope, targetBranchId)
      }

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
      const [record] = await db
        .select({ id: dealers.id, name: dealers.name, branchId: warehouses.branchId })
        .from(dealers)
        .leftJoin(warehouses, eq(dealers.warehouseId, warehouses.id))
        .where(eq(dealers.id, id))
      if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })

      // Station 1.9b, disposition W: a dealer belongs to the branch of its
      // warehouse, so the branch of that warehouse has to be inside the scope
      // of the person before the dealer is deactivated.
      requireBranchAccess(scopeOf(session), record.branchId)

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
