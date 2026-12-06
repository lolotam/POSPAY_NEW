import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { heldSales } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { createHeldSaleSchema } from '@/lib/validation/schemas/held-sales'
import { toDbAmount } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET single held sale (for recall)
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

    // Execute with RLS tenant context
    return await withTenant(session.user.tenantId, async (db) => {
      const heldSale = await db.query.heldSales.findFirst({
        where: eq(heldSales.id, id),
        with: {
          customer: true,
          vehicle: true,
          heldByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      if (!heldSale) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      return NextResponse.json(heldSale)
    })
  } catch (error) {
    logError('api/held-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch held sale' }, { status: 500 })
  }
}

// PUT update a held sale (the cart of a recalled hold is held again)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const parsed = await validateBody(request, createHeldSaleSchema)
    if (!parsed.success) return parsed.response
    const { customerId, vehicleId, cartItems, subtotal, notes, customerName, vehiclePlate, vehicleDescription, warehouseId } = parsed.data

    return await withTenant(session.user.tenantId, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)
      const normalizedCartItems = cartItems.map((item) => ({
        ...item,
        unitPrice: moneyText(toAmountText(item.unitPrice), currency),
        total: moneyText(toAmountText(item.total), currency),
      }))

      // The hold is locked and changed in one transaction (lock order: held sale ->
      // write): a failure keeps the original hold, so the stock of the old hold is
      // never released twice (station 1.10, F9).
      const updated = await db.transaction(async (tx) => {
        const [currentHold] = await tx
          .select()
          .from(heldSales)
          .where(and(
            eq(heldSales.id, id),
            eq(heldSales.tenantId, session.user.tenantId),
          ))
          .for('update')

        if (!currentHold) return null

        // The hold number is kept: the hold of the cashier stays the same hold.
        const [row] = await tx
          .update(heldSales)
          .set({
            customerId: customerId || null,
            vehicleId: vehicleId || null,
            warehouseId: warehouseId || null,
            customerName: customerName || null,
            vehiclePlate: vehiclePlate || null,
            vehicleDescription: vehicleDescription || null,
            cartItems: normalizedCartItems,
            subtotal: toDbAmount(toAmountText(subtotal || 0), currency, { integerDigits: 11 }),
            notes: notes || null,
          })
          .where(and(
            eq(heldSales.id, id),
            eq(heldSales.tenantId, session.user.tenantId),
          ))
          .returning()

        return row ?? null
      })

      if (!updated) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'held-sale', 'updated', id)
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id })

      return NextResponse.json(updated)
    })
  } catch (error) {
    logError('api/held-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to update held sale' }, { status: 500 })
  }
}

// DELETE held sale (after recall or manual delete)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session.user.tenantId, async (db) => {
      const [deleted] = await db.delete(heldSales)
        .where(eq(heldSales.id, id))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'held-sale', 'deleted', id)
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    logError('api/held-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to delete held sale' }, { status: 500 })
  }
}
