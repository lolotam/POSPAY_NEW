import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { heldSales, warehouses } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { createHeldSaleSchema } from '@/lib/validation/schemas/held-sales'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { computeHoldExpiry, resolveHeldSaleReferences } from '@/lib/held-sales/references'
import { sameHoldRevision } from '@/lib/held-sales/revision'
import { branchIdOf, lockBoundShift, resolveBranch } from '@/lib/branches/operations'
import { assertStampsAgree } from '@/lib/branches/writers'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { HierarchyConflictError } from '@/lib/branches/errors'
import { assertRowFoundInScope, scopeOf, visibleRow } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch, loadBranchStaff } from '@/lib/branches/staff'
import { validatePerformerShares } from '@/lib/sales/performers'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  buildHeldSaleCartSnapshots,
  extractUomClient,
  handleDeferredUnversionedHoldRequest,
  heldSaleBodyOptions,
  parseHeldSaleCartItems,
} from '@/lib/uom/holds'
import { uomErrorResponse } from '@/lib/uom/http'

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
    return await withTenant(session, async (db) => {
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

      // Station 1.9b (D): a hold of another branch is invisible to a scoped
      // person, so it is answered like a hold that does not exist: the same
      // body as a missing id.
      const visible = visibleRow(scopeOf(session), heldSale)
      if (!visible) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      parseHeldSaleCartItems(visible.cartItems, { allowEmpty: true, strictLegacyQuantity: false })

      // Station 4.3: the people of the lines of the hold are checked against
      // the staff of the branch of the hold. The hold was taken before, and a
      // person may have left the branch since. The lines whose people are not
      // valid any more are named in the answer, so the reader of the hold
      // knows they have to be picked again.
      // The scope check above already refused a hold of another branch, so the
      // branch of the hold is inside the scope of the reader here: the staff of
      // that branch may be read.
      const holdBranchId = visible.branchId
      const holdItems = (visible.cartItems as Array<{
        name?: string
        performers?: Array<{ userId: string; shareBps: number }>
      }>) ?? []
      const performerIds = Array.from(new Set(
        holdItems.flatMap((item) => (item.performers ?? []).map((performer) => performer.userId)),
      ))

      const invalidPerformerLines: string[] = []
      if (holdBranchId && performerIds.length > 0) {
        const staff = await loadBranchStaff(db, session.user.tenantId, holdBranchId)
        const allowed = new Set(staff.map((member) => member.id))
        for (const item of holdItems) {
          const performers = item.performers ?? []
          if (performers.length === 0) continue
          const sharesValid = validatePerformerShares(performers).ok
          const notAllowed = performers.some((performer) => !allowed.has(performer.userId))
          if (!sharesValid || notAllowed) {
            invalidPerformerLines.push(item.name ?? '')
          }
        }
      }

      return NextResponse.json({ ...visible, performersInvalid: invalidPerformerLines })
    })
  } catch (error) {
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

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

    const deferredRefusal = await handleDeferredUnversionedHoldRequest(request, session)
    if (deferredRefusal) return deferredRefusal

    const parsed = await validateBody(request, createHeldSaleSchema, heldSaleBodyOptions)
    if (!parsed.success) return parsed.response
    const {
      uomContractVersion,
      customerId,
      vehicleId,
      cartItems,
      subtotal,
      notes,
      customerName,
      vehiclePlate,
      vehicleDescription,
      warehouseId,
      expirationHours,
      heldSaleRevision,
      posOpeningEntryId,
    } = parsed.data

    // Station 4.3: the shares of the performers of the lines of the hold are
    // checked before anything is written. The rule of the branch (who may
    // serve a line) runs inside the transaction, once the branch of the hold
    // is known.
    for (const [index, cartItem] of cartItems.entries()) {
      const validation = validatePerformerShares(cartItem.performers)
      if (!validation.ok) {
        return NextResponse.json({
          error: validation.message,
          code: 'PERFORMERS_INVALID',
          reason: validation.reason,
          line: index + 1,
        }, { status: 400 })
      }
    }

    // The actor is the resolved tenant user: the shift of a hold can only be
    // bound to the shift of the cashier that holds the cart.
    const userId = await resolveUserIdRequired(session)

    // R2: a re-hold says which revision of the hold it updates. Without it the caller
    // cannot prove that it holds the current hold, so the hold is left alone.
    if (!heldSaleRevision) {
      return NextResponse.json(
        { error: 'The revision of the held sale is required' },
        { status: 400 },
      )
    }

    return await withTenant(session, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The hold is locked and changed in one transaction (lock order: held sale ->
      // write): a failure keeps the original hold, so the stock of the old hold is
      // never released twice (station 1.10, F9).
      type HeldSaleUpdate =
        | { error: null; status: number; row: typeof heldSales.$inferSelect | null }
        | { error: string; status: number; row: null; reason?: string; code?: string; line?: number }

      const updated = await db.transaction(async (tx): Promise<HeldSaleUpdate> => {
        // K2: the shift is locked BEFORE the hold. The binding of the hold is
        // read without a lock first, so the shift that has to be locked is
        // known before the hold itself is locked.
        const [snapshot] = await tx
          .select()
          .from(heldSales)
          .where(and(
            eq(heldSales.id, id),
            eq(heldSales.tenantId, session.user.tenantId),
          ))

        // Station 1.9b, B27: fail when RLS hides the hold.
        assertRowFoundInScope(scopeOf(session), snapshot)

        // Station 1.8, K7: the shift of a hold is bound. It can neither be
        // rebound nor cleared, and an omitted field keeps the stored value.
        // The stock location of the hold: an omitted field keeps the stored
        // value, so a re-hold never clears it (K7).
        if (
          (posOpeningEntryId === null && snapshot.posOpeningEntryId) ||
          (posOpeningEntryId &&
            snapshot.posOpeningEntryId &&
            posOpeningEntryId !== snapshot.posOpeningEntryId)
        ) {
          return {
            error: 'The held cart is bound to a shift and cannot be moved to another shift.',
            status: 409,
            row: null,
            reason: 'HELD_SHIFT_MISMATCH',
          }
        }

        const nextOpeningEntryId =
          posOpeningEntryId === undefined
            ? snapshot.posOpeningEntryId
            : posOpeningEntryId ?? null

        // The stock location of the hold: an omitted field keeps the stored
        // value, so a re-hold never clears it (K7).
        const nextWarehouseId =
          warehouseId === undefined ? snapshot.warehouseId : warehouseId ?? null

        // The shift of this update is locked FOR SHARE before the hold is
        // locked (K2). A hold that is already bound keeps the shift it was
        // taken in; a hold that is bound now takes the shift of the cashier
        // that holds the cart again.
        let shiftLock: { branchId: string; warehouseId: string } | null = null
        try {
          if (nextOpeningEntryId) {
            if (snapshot.posOpeningEntryId) {
              shiftLock = await lockBoundShift(
                tx as unknown as TenantDb,
                session.user.tenantId,
                nextOpeningEntryId,
              )
              // The stock location of a hold that is bound to a shift is the
              // stock location of that shift: a request that names another
              // one is refused, not silently ignored (station 1.8).
              if (
                warehouseId !== undefined &&
                warehouseId !== shiftLock.warehouseId
              ) {
                throw new HierarchyConflictError(
                  'WAREHOUSE_MISMATCH',
                  'The stock location of the request is not the one of this shift.'
                )
              }
            } else {
              const shift = await resolveBranch(
                tx as unknown as TenantDb,
                session.user.tenantId,
                {
                  kind: 'shift',
                  openingEntryId: nextOpeningEntryId,
                  actorUserId: userId,
                  requestedWarehouseId: nextWarehouseId,
                }
              )
              if (shift.kind !== 'shift') {
                // The resolver answers a shift with a shift.
                throw new Error('The shift of the hold was not resolved.')
              }
              shiftLock = { branchId: shift.branchId, warehouseId: shift.warehouseId }
            }
          }
        } catch (error) {
          const conflict = hierarchyErrorResponse(error)
          if (conflict) {
            const body = (await conflict.json()) as { error?: string; reason?: string }
            return {
              error: body.error ?? 'The held cart does not fit this update.',
              status: conflict.status,
              row: null,
              reason: body.reason,
            }
          }
          throw error
        }

        // B8 (fix round 4): the amount of a hold is money of its branch, so
        // the re-hold takes the SAME branch lock the close of a shift takes.
        // The branch is resolved BEFORE the hold is locked: the locks of
        // this write are the shift, then the branch lock of the open table
        // bills, then the hold.
        const branchIdsOfHold = new Set<string>([snapshot.branchId])
        if (shiftLock) branchIdsOfHold.add(shiftLock.branchId)
        if (!shiftLock && nextWarehouseId) {
          const [warehouseRow] = await tx
            .select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(
              eq(warehouses.id, nextWarehouseId),
              eq(warehouses.tenantId, session.user.tenantId),
            ))
            .limit(1)
          if (warehouseRow) branchIdsOfHold.add(warehouseRow.branchId)
        }
        // The branches are locked in the order of their ids, so two writers
        // of two branches never wait for each other.
        for (const branchId of [...branchIdsOfHold].sort()) {
          await lockBranchTableBills(tx, session.user.tenantId, branchId)
        }

        // The hold is locked FOR UPDATE after its shift (K2).
        const [currentHold] = await tx
          .select()
          .from(heldSales)
          .where(and(
            eq(heldSales.id, id),
            eq(heldSales.tenantId, session.user.tenantId),
          ))
          .for('update')

        // Station 1.9b, B27: fail when RLS hides the hold under the row lock.
        assertRowFoundInScope(scopeOf(session), currentHold)

        // The binding that was read before the lock is compared again under
        // it: a hold that another cashier rebound in the meantime is stale.
        if (
          currentHold.posOpeningEntryId !== snapshot.posOpeningEntryId ||
          currentHold.warehouseId !== snapshot.warehouseId ||
          currentHold.branchId !== snapshot.branchId
        ) {
          return { error: 'Held sale was changed by another cashier', status: 409, row: null }
        }

        // R2: the revision of the hold (the moment it expires) is compared under the row
        // lock. Another cashier that re-held the cart in the meantime renewed it: the
        // stale copy must not overwrite the newer hold.
        if (!sameHoldRevision(currentHold.expiresAt, heldSaleRevision)) {
          return { error: 'Held sale was changed by another cashier', status: 409, row: null }
        }

        // A hold that is bound to a shift keeps the stock location of that
        // shift: it never drifts to another stock location and never to NULL.
        const effectiveWarehouseId = shiftLock ? shiftLock.warehouseId : nextWarehouseId

        // F6: the references of the hold must belong to the tenant. The foreign keys
        // of the table only check that the row exists, so every reference is checked
        // here with an explicit tenant filter (WSR-012), inside the transaction that
        // writes the hold.
        const references = await resolveHeldSaleReferences(
          scopeOf(session),
          tx as unknown as TenantDb,
          session.user.tenantId,
          { customerId, vehicleId, warehouseId: effectiveWarehouseId },
        )
        if (!references.ok) {
          return { error: references.error, status: 400, row: null }
        }

        // The branch of the hold after this update.
        let nextBranchId = currentHold.branchId
        try {
          if (shiftLock) {
            // A hold that belongs to a shift sits on the branch of that shift.
            nextBranchId = shiftLock.branchId
          } else if (nextWarehouseId) {
            const warehouse = await resolveBranch(
              tx as unknown as TenantDb,
              session.user.tenantId,
              { kind: 'warehouse', warehouseId: nextWarehouseId }
            )
            nextBranchId = branchIdOf(warehouse)
          }

          // Station 1.8 (K5): the branch of a hold is never re-stamped. A
          // hold that would move to another branch is a conflict, not a
          // silent re-stamp of the hold.
          assertStampsAgree(
            currentHold.branchId,
            nextBranchId,
            'This held cart belongs to another branch than the one it was taken at.',
          )
        } catch (error) {
          const conflict = hierarchyErrorResponse(error)
          if (conflict) {
            const body = (await conflict.json()) as { error?: string; reason?: string }
            return {
              error: body.error ?? 'The held cart does not fit this update.',
              status: conflict.status,
              row: null,
              reason: body.reason,
            }
          }
          throw error
        }

        // Station 1.9b, B27: the scope of the hold is already enforced above
        // by the check of the row under the lock, so no extra scope check runs
        // here.

        // Station 4.3: the people who served the lines of the hold must be
        // allowed in the branch of the hold. The check runs one query for
        // every line of the hold and before the hold is written.
        const performerIds = Array.from(new Set(
          cartItems.flatMap((cartItem) => (cartItem.performers ?? []).map((performer) => performer.userId)),
        ))
        if (performerIds.length > 0) {
          const staffCheck = await checkStaffAllowedInBranch(
            tx as unknown as TenantDb,
            session.user.tenantId,
            nextBranchId,
            performerIds,
          )
          if (!staffCheck.ok) {
            const refused = new Set(staffCheck.refused)
            const refusedLine = cartItems.findIndex((cartItem) =>
              (cartItem.performers ?? []).some((performer) => refused.has(performer.userId)),
            )
            return {
              error: 'A performer of this hold may not work in the branch of the hold.',
              status: 400,
              row: null,
              reason: 'NOT_ALLOWED',
              code: 'PERFORMERS_INVALID',
              line: refusedLine + 1,
            }
          }
        }
        const builtCart = await buildHeldSaleCartSnapshots(
          tx as unknown as TenantDb,
          extractUomClient(tx as unknown as TenantDb),
          {
            tenantId: session.user.tenantId,
            currency,
            uomContractVersion,
            rawRoot: uomContractVersion === 1 ? { uomContractVersion: 1 } : {},
            cartItems,
            subtotal,
          },
        )

        // The hold number is kept: the hold of the cashier stays the same hold.
        // F7: the hold is held again, so its expiry is renewed with the policy of a
        // new hold: an expired hold that is held again is listed again.
        const [row] = await tx
          .update(heldSales)
          .set({
            customerId: customerId || null,
            vehicleId: vehicleId || null,
            // Station 1.8: the stock location, the shift and the branch of the
            // hold are kept when the request does not name them.
            warehouseId: effectiveWarehouseId,
            branchId: nextBranchId,
            posOpeningEntryId: nextOpeningEntryId,
            customerName: customerName || null,
            vehiclePlate: vehiclePlate || null,
            vehicleDescription: vehicleDescription || null,
            cartItems: builtCart.cartItems,
            subtotal: builtCart.subtotal,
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
        return NextResponse.json(
          {
            error: updated.error,
            ...(updated.reason ? { reason: updated.reason } : {}),
            ...(updated.code ? { code: updated.code } : {}),
            ...(updated.line ? { line: updated.line } : {}),
          },
          { status: updated.status }
        )
      }

      if (!updated.row) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'held-sale', 'updated', id, { branchIds: [updated.row.branchId] })
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [updated.row.branchId] })

      return NextResponse.json(updated.row)
    })
  } catch (error) {
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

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
    return await withTenant(session, async (db) => {
      // Station 1.9, K6: the branch of the hold is read in the same
      // transaction, so a scoped person can only delete a hold of their own
      // branches. The read carries an explicit tenant predicate (WSR-012).
      const [hold] = await db
        .select({ id: heldSales.id, branchId: heldSales.branchId })
        .from(heldSales)
        .where(and(
          eq(heldSales.id, id),
          eq(heldSales.tenantId, session.user.tenantId),
        ))
        .limit(1)

      // Station 1.9b, B27: fail when RLS hides the hold.
      assertRowFoundInScope(scopeOf(session), hold)

      const [deleted] = await db.delete(heldSales)
        .where(and(
          eq(heldSales.id, id),
          eq(heldSales.tenantId, session.user.tenantId),
        ))
        .returning()

      if (!deleted) {
        return NextResponse.json({ error: 'Held sale not found' }, { status: 404 })
      }

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'held-sale', 'deleted', id, { branchIds: [deleted.branchId] })
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [deleted.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/held-sales/[id]', error)
    return NextResponse.json({ error: 'Failed to delete held sale' }, { status: 500 })
  }
}
