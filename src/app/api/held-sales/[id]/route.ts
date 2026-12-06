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
import { computeHoldExpiry, resolveHeldSaleReferences } from '@/lib/held-sales/references'
import { sameHoldRevision } from '@/lib/held-sales/revision'
import type { TenantDb } from '@/lib/db/tenant-context'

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
    const { customerId, vehicleId, cartItems, subtotal, notes, customerName, vehiclePlate, vehicleDescription, warehouseId, expirationHours, heldSaleRevision } = parsed.data

    // R2: a re-hold says which revision of the hold it updates. Without it the caller
    // cannot prove that it holds the current hold, so the hold is left alone.
    if (!heldSaleRevision) {
      return NextResponse.json(
        { error: 'The revision of the held sale is required' },
        { status: 400 },
      )
    }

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
      type HeldSaleUpdate =
        | { error: null; status: number; row: typeof heldSales.$inferSelect | null }
        | { error: string; status: number; row: null }

      const updated = await db.transaction(async (tx): Promise<HeldSaleUpdate> => {
        const [currentHold] = await tx
          .select()
          .from(heldSales)
          .where(and(
            eq(heldSales.id, id),
            eq(heldSales.tenantId, session.user.tenantId),
          ))
          .for('update')

        if (!currentHold) return { error: null, status: 404, row: null }

        // R2: the revision of the hold (the moment it expires) is compared under the row
        // lock. Another cashier that re-held the cart in the meantime renewed it: the
        // stale copy must not overwrite the newer hold.
        if (!sameHoldRevision(currentHold.expiresAt, heldSaleRevision)) {
          return { error: 'Held sale was changed by another cashier', status: 409, row: null }
        }

        // F6: the references of the hold must belong to the tenant. The foreign keys
        // of the table only check that the row exists, so every reference is checked
        // here with an explicit tenant filter (WSR-012), inside the transaction that
        // writes the hold.
        const references = await resolveHeldSaleReferences(
          tx as unknown as TenantDb,
          session.user.tenantId,
          { customerId, vehicleId, warehouseId },
        )
        if (!references.ok) {
          return { error: references.error, status: 400, row: null }
        }

        // The hold number is kept: the hold of the cashier stays the same hold.
        // F7: the hold is held again, so its expiry is renewed with the policy of a
        // new hold: an expired hold that is held again is listed again.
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
            expiresAt: computeHoldExpiry(expirationHours),
          })
          .where(and(
            eq(heldSales.id, id),
            eq(heldSales.tenantId, session.user.tenantId),
          ))
          .returning()

        return { error: null, status: 200, row: row ?? null }
      })

      // A reference outside the tenant is refused before the hold is written, and a hold
      // that another cashier changed is refused with 409 (station 1.10, R2).
      if (updated.error) {
        return NextResponse.json({ error: updated.error }, { status: updated.status })
      }

      if (!updated.row) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'held-sale', 'updated', id)
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id })

      return NextResponse.json(updated.row)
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
