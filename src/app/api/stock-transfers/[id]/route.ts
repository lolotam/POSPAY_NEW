import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { stockTransfers, stockTransferItems, warehouseStock, stockMovements, warehouses, items as itemsTable, itemSerialNumbers } from '@/lib/db/schema'
import { eq, and, inArray, sql } from 'drizzle-orm'
import { allocateSerials, transferSerials } from '@/lib/inventory/serial-numbers'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logStatusChange } from '@/lib/utils/activity-log'
import { logError } from '@/lib/ai/error-logger'
import { TRANSIT_LOSS_REFERENCE } from '@/lib/inventory/transit-loss'
import { postStockTransferToGL, postStockAdjustmentToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateStockTransferSchema } from '@/lib/validation/schemas/stock'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { branchOfWarehouse, currentBranchOfWarehouse, assertStampsAgree } from '@/lib/branches/writers'
import { stockMovementInsert } from '@/lib/branches/inserts'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireAnyBranchAccess, requireBranchAccess, scopeOf, visibleRow, type BranchScope } from '@/lib/branches/scope'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'
import type { TenantDb } from '@/lib/db/tenant-context'

// GET single stock transfer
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
      const transfer = await db.query.stockTransfers.findFirst({
        where: eq(stockTransfers.id, id),
        with: {
          fromWarehouse: true,
          toWarehouse: true,
          requestedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          approvedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          shippedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          receivedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            with: {
              item: true,
            }
          },
        },
      })

      if (!transfer) {
        return NextResponse.json({ error: 'Stock transfer not found' }, { status: 404 })
      }

      // Station 1.9b, B3: a transfer belongs to the branch it leaves from and
      // to the branch it goes to, so it is visible when ONE of the two ends is
      // inside the scope of the person. A transfer outside the scope does not
      // exist for the person, so the answer is the answer of a transfer that
      // does not exist.
      const scope = scopeOf(session)
      const visible =
        visibleRow(scope, { branchId: transfer.fromBranchId }) !== null ||
        visibleRow(scope, { branchId: transfer.toBranchId }) !== null
      if (!visible) {
        return NextResponse.json({ error: 'Stock transfer not found' }, { status: 404 })
      }

      // QA #226: the transit losses of the receipt, with the reason given.
      const transitLosses = await db
        .select({
          itemId: stockMovements.itemId,
          quantity: stockMovements.quantity,
          reason: stockMovements.notes,
          createdAt: stockMovements.createdAt,
        })
        .from(stockMovements)
        .where(and(
          eq(stockMovements.tenantId, session.user.tenantId),
          eq(stockMovements.referenceType, TRANSIT_LOSS_REFERENCE),
          eq(stockMovements.referenceId, transfer.id),
        ))

      return NextResponse.json({ ...transfer, transitLosses })
    })
  } catch (error) {
    logError('api/stock-transfers/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch stock transfer' }, { status: 500 })
  }
}

// PUT update stock transfer (status changes, items, etc.)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return permError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updateStockTransferSchema)
    if (!parsed.success) return parsed.response
    const { action, notes, cancellationReason, items: updatedItems, receivedItems, shortfallReason, expectedUpdatedAt } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Get current transfer
      const transfer = await db.query.stockTransfers.findFirst({
        where: eq(stockTransfers.id, id),
        with: {
          items: {
            with: {
              item: true,
            }
          },
          fromWarehouse: true,
          toWarehouse: true,
        },
      })

      if (!transfer) {
        return NextResponse.json({ error: 'Stock transfer not found' }, { status: 404 })
      }

      // Station 1.9, K6: a transfer touches two branches, so the person has to
      // be allowed to act in one of them before the transfer is touched. The
      // leg that moves the goods has its own check: the shipment is the leg of
      // the source, the receipt the leg of the destination, and the
      // cancellation either end.
      requireAnyBranchAccess(scopeOf(session), transfer.fromBranchId, transfer.toBranchId)

      // Optimistic locking - check if transfer was modified since client fetched it
      if (expectedUpdatedAt) {
        const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
        const serverUpdatedAt = transfer.updatedAt ? new Date(transfer.updatedAt).getTime() : 0
        if (serverUpdatedAt > clientUpdatedAt) {
          return NextResponse.json({
            error: 'This transfer was modified by another user. Please refresh and try again.',
            code: 'CONFLICT'
          }, { status: 409 })
        }
      }

      // Handle different actions
      switch (action) {
        case 'submit_for_approval':
          return await handleSubmitForApproval(db, session, transfer)

        case 'approve':
          return await handleApprove(db, session, transfer, userId)

        case 'reject':
          return await handleReject(db, session, transfer, cancellationReason || '', userId)

        case 'ship':
          return await handleShip(db, session, transfer, userId)

        case 'receive':
          return await handleReceive(db, session, transfer, receivedItems || [], userId, shortfallReason)

        case 'cancel':
          return await handleCancel(db, session, transfer, cancellationReason || '', userId)

        case 'update':
          const permError = requirePermission(session, 'manageInventory')
          if (permError) return permError

          // Salon 4.2: services carry no stock. The check runs before the
          // branch check (so a service item is answered as a service item and
          // not as a branch refusal) and before any write, so a rejected
          // update changes nothing.
          if (updatedItems) {
            const serviceItems = await findServiceItems(
              db,
              session.user.tenantId,
              updatedItems.map((item) => item.itemId)
            )

            if (serviceItems.length > 0) {
              return NextResponse.json(serviceItemResponse(
                `"${serviceItems[0].name}" is a service and cannot be moved between stock locations.`
              ), { status: 400 })
            }
          }

          // Station 1.9, K6: the draft changes the goods that leave the
          // source branch, so the branch of the source has to be inside the
          // scope of the person.
          requireBranchAccess(scopeOf(session), transfer.fromBranchId)

          // Only allow updates in draft status
          if (transfer.status !== 'draft') {
            return NextResponse.json({
              error: 'Can only update transfers in draft status'
            }, { status: 400 })
          }

          // Update notes if provided
          if (notes !== undefined) {
            await db.update(stockTransfers)
              .set({ notes, updatedAt: new Date() })
              .where(eq(stockTransfers.id, id))
          }

          // Update items if provided (atomic delete+insert in transaction)
          if (updatedItems) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await db.transaction(async (tx: any) => {
              // Delete existing items
              await tx.delete(stockTransferItems).where(eq(stockTransferItems.transferId, id))

              // Insert new items
              for (const item of updatedItems) {
                await tx.insert(stockTransferItems).values({
                  tenantId: session.user.tenantId,
                  transferId: id,
                  itemId: item.itemId,
                  quantity: item.quantity.toString(),
                  notes: item.notes,
                })
              }
            })
          }

          const updated = await db.query.stockTransfers.findFirst({
            where: eq(stockTransfers.id, id),
            with: {
              fromWarehouse: true,
              toWarehouse: true,
              requestedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
              items: {
                with: {
                  item: true,
                }
              },
            },
          })

          logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
          return NextResponse.json(updated)

        default:
          return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
      }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    if (message.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: message.replace('VALIDATION:', '') }, { status: 400 })
    }

    // Station 1.8: a site conflict of the resolver is a 409 with a stable
    // reason, and an access refusal is a 403. Every leg of the transfer is
    // rolled back, because the conflict is thrown inside the transaction.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/stock-transfers/[id]', error)
    return NextResponse.json({ error: 'Failed to update stock transfer' }, { status: 500 })
  }
}

// DELETE stock transfer (only in draft status)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      const transfer = await db.query.stockTransfers.findFirst({
        where: eq(stockTransfers.id, id),
      })

      if (!transfer) {
        return NextResponse.json({ error: 'Stock transfer not found' }, { status: 404 })
      }

      if (transfer.status !== 'draft') {
        return NextResponse.json({
          error: 'Can only delete transfers in draft status'
        }, { status: 400 })
      }

      // Station 1.9, K6: the transfer touches two branches, so the person has
      // to be allowed to act in one of them before it is deleted.
      requireAnyBranchAccess(scopeOf(session!), transfer.fromBranchId, transfer.toBranchId)

      // Delete items first
      await db.delete(stockTransferItems).where(eq(stockTransferItems.transferId, id))

      // Delete transfer
      await db.delete(stockTransfers).where(eq(stockTransfers.id, id))

      logAndBroadcast(session!.user.tenantId, 'stock-transfer', 'deleted', id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/stock-transfers/[id]', error)
    return NextResponse.json({ error: 'Failed to delete stock transfer' }, { status: 500 })
  }
}

// Helper functions for status transitions

/**
 * The branch of one leg of a transfer.
 *
 * A transfer has two ends, and each end has its own stamp. The leg that
 * changes the stock or the reservation of a stock location uses the stamp of
 * THAT end, and that stamp has to agree with the branch the stock location
 * sits on today: a stock location that was moved to another branch makes the
 * leg fail before anything is written (spec section 5).
 *
 * The stock location is locked FOR SHARE by the resolver, so it cannot move
 * between this decision and the movement below.
 */
async function resolveLegBranch(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tx: any,
  tenantId: string,
  warehouseId: string,
  storedStamp: string,
  label: string,
  options?: { historical?: boolean }
): Promise<string> {
  // Station 1.8: an approval and a shipment move the goods forward, so the
  // branch of the stock location has to be usable NOW: a branch that was
  // deactivated refuses the transfer (spec section 5).
  //
  // A transfer that is in transit is received or cancelled on the branch it
  // was stamped with. The stock location only has to sit on that branch NOW:
  // a branch that was deactivated in the meantime does not stop the transfer
  // (spec section 2 and section 5).
  const currentBranchId = options?.historical
    ? await currentBranchOfWarehouse(
        tx as unknown as TenantDb,
        tenantId,
        warehouseId
      )
    : await branchOfWarehouse(tx as unknown as TenantDb, tenantId, warehouseId)
  assertStampsAgree(
    storedStamp,
    currentBranchId,
    `The ${label} of this transfer is on another branch than the transfer end it belongs to.`
  )
  return storedStamp
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleSubmitForApproval(db: any, session: any, transfer: any) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const permError = requirePermission({ user: session.user } as any, 'manageInventory')
  if (permError) return permError

  // Station 1.9, K6: the transfer leaves the source branch, so the branch of
  // the source has to be inside the scope of the person.
  requireBranchAccess(scopeOf(session), transfer.fromBranchId)

  if (transfer.status !== 'draft') {
    return NextResponse.json({
      error: 'Can only submit draft transfers for approval'
    }, { status: 400 })
  }

  // Wrap in transaction with FOR UPDATE locks to prevent race conditions
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    // Lock transfer row first
    const [lockedTransfer] = await tx
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, transfer.id))
      .for('update')

    if (!lockedTransfer || lockedTransfer.status !== 'draft') {
      throw new Error('VALIDATION:Transfer is no longer in draft status')
    }

    // Validate stock availability with locks to ensure accurate check
    for (const item of transfer.items) {
      const [lockedStock] = await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.fromWarehouseId),
          eq(warehouseStock.itemId, item.itemId)
        ))
        .for('update')

      const available = parseFloat(lockedStock?.currentStock || '0')
      const reserved = parseFloat(lockedStock?.reservedStock || '0')
      const requested = parseFloat(item.quantity)

      // Check available stock (current - already reserved)
      if ((available - reserved) < requested) {
        throw new Error(`VALIDATION:Insufficient stock for ${item.item.name}. Available: ${Number((available - reserved).toFixed(3))}, Requested: ${requested}`)
      }
    }

    const [updated] = await tx.update(stockTransfers)
      .set({ status: 'pending_approval', updatedAt: new Date() })
      .where(eq(stockTransfers.id, transfer.id))
      .returning()

    return updated
  })

  logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', transfer.id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  return NextResponse.json(result)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleApprove(db: any, session: any, transfer: any, userId: string) {
  // STW-3: Use requirePermission for consistent authorization
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const permError = requirePermission({ user: session.user } as any, 'manageInventory')
  if (permError) return permError

  // Station 1.9, K6: the approval reserves the stock at the SOURCE, so the
  // branch of the source has to be inside the scope of the person. A person
  // who may only act in the destination branch may not approve a transfer
  // that reserves the stock of another branch.
  requireBranchAccess(scopeOf(session), transfer.fromBranchId)

  if (transfer.status !== 'pending_approval') {
    return NextResponse.json({
      error: 'Can only approve transfers pending approval'
    }, { status: 400 })
  }

  // Wrap in transaction to ensure atomicity of approval + reservation
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    // Lock transfer to prevent concurrent approval
    const [lockedTransfer] = await tx
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, transfer.id))
      .for('update')

    if (!lockedTransfer || lockedTransfer.status !== 'pending_approval') {
      throw new Error('VALIDATION:Transfer is no longer pending approval')
    }

    // Station 1.8 (K5): the approval reserves the stock at the SOURCE, so
    // the source leg is the leg that has to be checked.
    await resolveLegBranch(
      tx,
      session.user.tenantId,
      lockedTransfer.fromWarehouseId,
      lockedTransfer.fromBranchId,
      'source stock location'
    )

    // STW-7: Re-validate warehouses are still active
    const fromWarehouse = await tx.query.warehouses.findFirst({
      where: and(eq(warehouses.id, transfer.fromWarehouseId), eq(warehouses.isActive, true)),
    })
    if (!fromWarehouse) {
      throw new Error('VALIDATION:Source warehouse is no longer active')
    }

    const toWarehouse = await tx.query.warehouses.findFirst({
      where: and(eq(warehouses.id, transfer.toWarehouseId), eq(warehouses.isActive, true)),
    })
    if (!toWarehouse) {
      throw new Error('VALIDATION:Destination warehouse is no longer active')
    }

    const [approved] = await tx.update(stockTransfers)
      .set({
        status: 'approved',
        approvedBy: userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(stockTransfers.id, transfer.id))
      .returning()

    // 8G: Increment reservedStock on source warehouse for each transfer item
    for (const item of transfer.items) {
      const transferQty = parseFloat(item.quantity)
      await tx.update(warehouseStock)
        .set({
          reservedStock: sql`${warehouseStock.reservedStock} + ${transferQty}`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.fromWarehouseId),
          eq(warehouseStock.itemId, item.itemId)
        ))
    }

    return approved
  })

  // STW-6: Log status change
  await logStatusChange(db, session.user.tenantId, userId, 'stock_transfer', transfer.id,
    'pending_approval', 'approved')

  logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', transfer.id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  return NextResponse.json(result)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleReject(db: any, session: any, transfer: any, reason: string | undefined, userId: string) {
  // STW-3: Use requirePermission for consistent authorization
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const permError = requirePermission({ user: session.user } as any, 'manageInventory')
  if (permError) return permError

  // Station 1.9, K6: the rejection stops a transfer that leaves the source
  // branch, so the branch of the source has to be inside the scope of the
  // person.
  requireBranchAccess(scopeOf(session), transfer.fromBranchId)

  if (transfer.status !== 'pending_approval') {
    return NextResponse.json({
      error: 'Can only reject transfers pending approval'
    }, { status: 400 })
  }

  // QA P3: the person who rejects says why; the reason is stored as given.
  const rejectionReason = (reason ?? '').trim()
  if (!rejectionReason) {
    return NextResponse.json({ error: 'A reason is required to reject a transfer' }, { status: 400 })
  }

  // STW-8: Use distinct 'rejected' status instead of 'cancelled'
  const [updated] = await db.update(stockTransfers)
    .set({
      status: 'rejected',
      rejectedBy: userId,
      rejectedAt: new Date(),
      rejectionReason,
      updatedAt: new Date(),
    })
    // The status read above is not locked: an approval that lands first
    // must win, so the rejection only applies to a transfer still pending.
    .where(and(eq(stockTransfers.id, transfer.id), eq(stockTransfers.status, 'pending_approval')))
    .returning()
  if (!updated) {
    return NextResponse.json({ error: 'Transfer is no longer pending approval' }, { status: 409 })
  }

  // STW-6: Log status change
  await logStatusChange(db, session.user.tenantId, userId, 'stock_transfer', transfer.id,
    'pending_approval', 'rejected', rejectionReason)

  logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', transfer.id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  return NextResponse.json(updated)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleShip(db: any, session: any, transfer: any, userId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const permError = requirePermission({ user: session.user } as any, 'manageInventory')
  if (permError) return permError

  if (transfer.status !== 'approved') {
    return NextResponse.json({
      error: 'Can only ship approved transfers'
    }, { status: 400 })
  }

  // Issue #63: Wrap ship in transaction with FOR UPDATE locks
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    // STW-7: Re-validate warehouses are still active
    const fromWarehouse = await tx.query.warehouses.findFirst({
      where: and(eq(warehouses.id, transfer.fromWarehouseId), eq(warehouses.isActive, true)),
    })
    if (!fromWarehouse) {
      throw new Error('VALIDATION:Source warehouse is no longer active')
    }

    const toWarehouse = await tx.query.warehouses.findFirst({
      where: and(eq(warehouses.id, transfer.toWarehouseId), eq(warehouses.isActive, true)),
    })
    if (!toWarehouse) {
      throw new Error('VALIDATION:Destination warehouse is no longer active')
    }

    // Station 1.8: the goods leave the SOURCE, so the source leg is the leg
    // that has to be checked and that stamps the movement.
    const sourceBranchId = await resolveLegBranch(
      tx,
      session.user.tenantId,
      transfer.fromWarehouseId,
      transfer.fromBranchId,
      'source stock location'
    )

    // Station 1.9, K6: the shipment is the leg of the source, so the branch
    // of the source has to be inside the scope of the person.
    requireBranchAccess(scopeOf(session), sourceBranchId)

    // Deduct stock from source warehouse with FOR UPDATE locks
    for (const item of transfer.items) {
      const [stock] = await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.fromWarehouseId),
          eq(warehouseStock.itemId, item.itemId)
        ))
        .for('update')

      const currentStock = parseFloat(stock?.currentStock || '0')
      const transferQty = parseFloat(item.quantity)

      if (currentStock < transferQty) {
        throw new Error(`VALIDATION:Insufficient stock for ${item.item.name}. Available: ${currentStock}, Requested: ${transferQty}`)
      }

      // Update stock and release reservation (8G)
      if (stock) {
        await tx.update(warehouseStock)
          .set({
            currentStock: (currentStock - transferQty).toString(),
            reservedStock: sql`GREATEST(0, ${warehouseStock.reservedStock} - ${transferQty})`,
            updatedAt: new Date(),
          })
          .where(eq(warehouseStock.id, stock.id))
      }

      // Record stock movement
      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId: session.user.tenantId,
        warehouseId: transfer.fromWarehouseId,
        itemId: item.itemId,
        type: 'out',
        quantity: transferQty.toString(),
        // Station 1.8: the goods leave the SOURCE, so the movement carries
        // the branch of the source leg.
        branchId: sourceBranchId,
        referenceType: 'stock_transfer',
        referenceId: transfer.id,
        notes: `Transfer to ${transfer.toWarehouse?.name || 'another warehouse'}`,
        createdBy: userId,
      }))

      // Serial number tracking: transfer serials from source to destination warehouse
      const itemRecord = await tx.query.items.findFirst({
        where: eq(itemsTable.id, item.itemId),
        columns: { trackSerialNumbers: true }
      })

      if (itemRecord?.trackSerialNumbers) {
        // Find available serials for this item in source warehouse
        const availableSerials = await tx.select()
          .from(itemSerialNumbers)
          .where(and(
            eq(itemSerialNumbers.itemId, item.itemId),
            eq(itemSerialNumbers.warehouseId, transfer.fromWarehouseId),
            eq(itemSerialNumbers.status, 'available'),
          ))
          .limit(Math.ceil(transferQty))

        if (availableSerials.length > 0) {
          const serialIds = availableSerials.map((s: { id: string }) => s.id)
          await transferSerials(scopeOf(session), tx, {
            tenantId: session.user.tenantId,
            serialNumberIds: serialIds,
            toWarehouseId: transfer.toWarehouseId,
            referenceType: 'stock_transfer',
            referenceId: transfer.id,
            changedBy: userId,
            notes: `Transfer to ${transfer.toWarehouse?.name || 'destination warehouse'}`,
          })

          // Persist picked serial IDs on the transfer item
          await tx.update(stockTransferItems)
            .set({ serialNumberIds: serialIds })
            .where(eq(stockTransferItems.id, item.id))
        }
      }
    }

    const [updated] = await tx.update(stockTransfers)
      .set({
        status: 'in_transit',
        shippedAt: new Date(),
        shippedBy: userId,
        updatedAt: new Date(),
      })
      .where(eq(stockTransfers.id, transfer.id))
      .returning()

    return updated
  })

  // STW-6: Log status change
  await logStatusChange(db, session.user.tenantId, userId, 'stock_transfer', transfer.id,
    'approved', 'in_transit')

  logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', transfer.id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', transfer.fromWarehouseId, { branchIds: [transfer.fromBranchId].filter(Boolean) })
  // WS-3: Broadcast specific item IDs (not 'all')
  for (const item of transfer.items) {
    logAndBroadcast(session.user.tenantId, 'item', 'updated', item.itemId, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  }

  return NextResponse.json(result)
}

// Quantities are numeric(12,3): the receipt works in thousandths so a
// shortfall is exact and matches what the columns store.
const toMilli = (value: string | number) => Math.round(Number(value) * 1000)

/** missingSerialIds is null when the receipt did not name them at all (a client without the picker). */
type ReceiptLine = { shippedMilli: number; receivedMilli: number; missingSerialIds: string[] | null }

/**
 * STW-5: the received quantity of each line, keyed by the id of the line. A
 * line named by its id wins; a product id is accepted only when exactly one
 * line carries that product. A line the receipt does not name arrives in full.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveReceipt(lines: any[], receivedItems: any[] | undefined): Map<string, ReceiptLine> | string {
  const receipt = new Map<string, ReceiptLine>()
  for (const line of lines) {
    receipt.set(line.id, { shippedMilli: toMilli(line.quantity), receivedMilli: toMilli(line.quantity), missingSerialIds: null })
  }
  const named = new Set<string>()
  const entries = receivedItems ?? []
  for (const entry of entries.filter((r) => r.transferItemId)) {
    const line = receipt.get(entry.transferItemId)
    if (!line) return 'A received line does not belong to this transfer'
    if (named.has(entry.transferItemId)) return 'A line is received more than once'
    line.receivedMilli = toMilli(entry.receivedQuantity)
    line.missingSerialIds = entry.missingSerialNumberIds ?? null
    named.add(entry.transferItemId)
  }
  for (const entry of entries.filter((r) => !r.transferItemId && r.itemId)) {
    const matches = lines.filter((line) => line.itemId === entry.itemId)
    if (matches.length !== 1) return 'A received item matches more than one line: name the line'
    if (named.has(matches[0].id)) return 'A line is received more than once'
    receipt.get(matches[0].id)!.receivedMilli = toMilli(entry.receivedQuantity)
    receipt.get(matches[0].id)!.missingSerialIds = entry.missingSerialNumberIds ?? null
    named.add(matches[0].id)
  }
  return receipt
}

/**
 * The serial numbers a line names as missing, checked against what the line
 * shipped. Returns the refusal, or null when the names fit the shortfall.
 *
 * The line shipped some units with a serial number (serialNumberIds) and, when
 * the source held fewer serials than the quantity, some units without one. The
 * missing serials are a subset of the shipped ones, and their count covers the
 * shortfall: at least the part the unserialized units cannot explain, at most
 * the shortfall itself.
 */
function missingSerialsRefusal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  transferItem: any,
  line: ReceiptLine,
): { error: string; code: string } | null {
  const shipped: string[] = transferItem.serialNumberIds ?? []
  const missing = line.missingSerialIds ?? []
  const shortMilli = line.shippedMilli - line.receivedMilli
  if (missing.length === 0 && shortMilli <= 0) return null
  if (shortMilli <= 0) {
    return { error: 'Missing serial numbers are named on a line that arrived in full', code: 'SERIAL_SHORTFALL_MISMATCH' }
  }
  const tracked = transferItem.item?.trackSerialNumbers || shipped.length > 0
  if (!tracked) {
    if (missing.length === 0) return null
    return { error: 'Missing serial numbers are named on an item without serial numbers', code: 'SERIAL_SHORTFALL_MISMATCH' }
  }
  if (shortMilli % 1000 !== 0) {
    return { error: 'A serial-tracked item arrives short by whole units', code: 'SERIAL_SHORTFALL_MISMATCH' }
  }
  // A receipt without the field comes from a client that cannot name serials:
  // it is refused even when an unserialized unit could explain the shortfall,
  // so a lost serial never stays available by omission. An explicit empty
  // list says the lost units were the unserialized ones.
  if (line.missingSerialIds === null && shipped.length > 0) {
    return { error: 'Name the serial numbers that did not arrive', code: 'SERIAL_SHORTFALL_NAMES_REQUIRED' }
  }
  const shortfall = shortMilli / 1000
  const unserialized = Math.max(0, line.shippedMilli / 1000 - shipped.length)
  const atLeast = Math.max(0, shortfall - unserialized)
  const atMost = Math.min(shortfall, shipped.length)
  if (new Set(missing).size !== missing.length || missing.some((id) => !shipped.includes(id))) {
    return { error: 'A missing serial number was not shipped on this line', code: 'SERIAL_SHORTFALL_MISMATCH' }
  }
  if (missing.length < atLeast || missing.length > atMost) {
    return {
      error: atLeast === atMost
        ? `Name the ${atLeast} serial number(s) that did not arrive`
        : `Name between ${atLeast} and ${atMost} serial number(s) that did not arrive`,
      code: missing.length === 0 ? 'SERIAL_SHORTFALL_NAMES_REQUIRED' : 'SERIAL_SHORTFALL_MISMATCH',
    }
  }
  // The ship moves ceil(quantity) serials, so a fractional line can carry
  // one more serial than whole units: the serials left can never exceed the
  // units that arrived.
  if (shipped.length - missing.length > Math.ceil(line.receivedMilli / 1000)) {
    return {
      error: `Name at least ${shipped.length - Math.ceil(line.receivedMilli / 1000)} serial number(s) that did not arrive`,
      code: missing.length === 0 ? 'SERIAL_SHORTFALL_NAMES_REQUIRED' : 'SERIAL_SHORTFALL_MISMATCH',
    }
  }
  return null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleReceive(db: any, session: any, transfer: any, receivedItems: any[] | undefined, userId: string, shortfallReason?: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const permError = requirePermission({ user: session.user } as any, 'manageInventory')
  if (permError) return permError

  if (transfer.status !== 'in_transit') {
    return NextResponse.json({
      error: 'Can only receive transfers in transit'
    }, { status: 400 })
  }

  // QA #226: a line received short is a transit loss. It needs a reason, and
  // it is written off (Dr stock adjustment, Cr stock), so the accounting
  // configuration is checked before anything is written, as the stock take
  // and the stock adjustment routes do.
  const receipt = resolveReceipt(transfer.items, receivedItems)
  if (typeof receipt === 'string') {
    return NextResponse.json({ error: receipt }, { status: 400 })
  }
  for (const transferItem of transfer.items) {
    const refusal = missingSerialsRefusal(transferItem, receipt.get(transferItem.id)!)
    if (refusal) return NextResponse.json(refusal, { status: 400 })
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shortLines = transfer.items.filter((transferItem: any) => {
    const line = receipt.get(transferItem.id)!
    return line.receivedMilli < line.shippedMilli
  })
  if (shortLines.length > 0) {
    if (!shortfallReason) {
      return NextResponse.json({
        error: 'A reason is required when goods arrive short',
        code: 'SHORTFALL_REASON_REQUIRED',
      }, { status: 400 })
    }
    const lossAcctError = await requireAccountingConfig(db, session.user.tenantId, 'stock_adjustment', { readThroughHandle: true })
    if (lossAcctError) return lossAcctError
  }

  // The transfer posting runs after the receipt commits: its configuration is
  // checked before anything is written, so a refusal never follows a saved
  // receipt.
  const acctError = await requireAccountingConfig(db, session.user.tenantId, 'stock_transfer', { readThroughHandle: true })
  if (acctError) return acctError

  // Issue #64: Wrap receive in transaction with FOR UPDATE locks
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    // Claim the transfer first: only one receipt can move it out of
    // in_transit, so a retry, a double click or a concurrent request never
    // credits the destination twice. The status read before the transaction
    // is not locked; this conditional update is the check that counts.
    const [updated] = await tx.update(stockTransfers)
      .set({
        status: 'completed',
        receivedAt: new Date(),
        receivedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(eq(stockTransfers.id, transfer.id), eq(stockTransfers.status, 'in_transit')))
      .returning()
    if (!updated) {
      throw new Error('VALIDATION:Transfer is no longer in transit')
    }

    // STW-7: Re-validate warehouses are still active
    const fromWarehouse = await tx.query.warehouses.findFirst({
      where: and(eq(warehouses.id, transfer.fromWarehouseId), eq(warehouses.isActive, true)),
    })
    if (!fromWarehouse) {
      throw new Error('VALIDATION:Source warehouse is no longer active')
    }

    const toWarehouse = await tx.query.warehouses.findFirst({
      where: and(eq(warehouses.id, transfer.toWarehouseId), eq(warehouses.isActive, true)),
    })
    if (!toWarehouse) {
      throw new Error('VALIDATION:Destination warehouse is no longer active')
    }

    // Station 1.8: the goods arrive at the DESTINATION, so the destination leg
    // is the leg that has to be checked and that stamps the movement.
    const destinationBranchId = await resolveLegBranch(
      tx,
      session.user.tenantId,
      transfer.toWarehouseId,
      transfer.toBranchId,
      'destination stock location',
      { historical: true }
    )

    // Station 1.9, K6: the receipt is the leg of the destination, so the
    // branch of the destination has to be inside the scope of the person.
    requireBranchAccess(scopeOf(session), destinationBranchId)

    // The write-offs are posted after every line has its stock and movements,
    // so two receipts never wait on each other between stock rows and GL rows.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const losses: { movementId: string; transferItem: any; shortfall: number }[] = []

    // Process each item
    for (const transferItem of transfer.items) {
      const line = receipt.get(transferItem.id)!
      const receivedQty = line.receivedMilli / 1000

      // STW-2: Validate received quantity doesn't exceed transferred
      const transferredQty = line.shippedMilli / 1000
      if (line.receivedMilli > line.shippedMilli) {
        throw new Error(`VALIDATION:Cannot receive ${receivedQty} of ${transferItem.item?.name || 'item'} when only ${transferredQty} was transferred`)
      }

      // Update received quantity on transfer item
      await tx.update(stockTransferItems)
        .set({ receivedQuantity: receivedQty.toString() })
        .where(eq(stockTransferItems.id, transferItem.id))

      // Lock and get or create stock record in destination warehouse
      const [existingDestStock] = await tx
        .select()
        .from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.toWarehouseId),
          eq(warehouseStock.itemId, transferItem.itemId)
        ))
        .for('update')

      if (existingDestStock) {
        // Update existing stock with SQL addition to avoid race
        await tx.update(warehouseStock)
          .set({
            currentStock: sql`${warehouseStock.currentStock} + ${receivedQty}`,
            updatedAt: new Date(),
          })
          .where(eq(warehouseStock.id, existingDestStock.id))
      } else {
        // Create new stock record using ON CONFLICT for safety
        await tx.insert(warehouseStock).values({
          tenantId: session.user.tenantId,
          warehouseId: transfer.toWarehouseId,
          itemId: transferItem.itemId,
          currentStock: receivedQty.toString(),
          minStock: '0',
        })
      }

      // Record stock movement
      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId: session.user.tenantId,
        warehouseId: transfer.toWarehouseId,
        itemId: transferItem.itemId,
        type: 'in',
        // The full shipped quantity arrives at the destination on paper; a
        // shortfall leaves again below as a transit loss, so the movements of
        // the destination add up to what it actually holds.
        quantity: transferredQty.toString(),
        // Station 1.8: the goods arrive at the DESTINATION, so the movement
        // carries the branch of the destination leg.
        branchId: destinationBranchId,
        referenceType: 'stock_transfer',
        referenceId: transfer.id,
        notes: `Transfer from ${transfer.fromWarehouse?.name || 'another warehouse'}`,
        createdBy: userId,
      }))

      const shortfall = (line.shippedMilli - line.receivedMilli) / 1000
      if (shortfall > 0) {
        const [loss] = await tx.insert(stockMovements).values(stockMovementInsert({
          tenantId: session.user.tenantId,
          warehouseId: transfer.toWarehouseId,
          itemId: transferItem.itemId,
          type: 'adjustment',
          quantity: (-shortfall).toString(),
          branchId: destinationBranchId,
          referenceType: TRANSIT_LOSS_REFERENCE,
          referenceId: transfer.id,
          notes: shortfallReason,
          createdBy: userId,
        })).returning()

        losses.push({ movementId: loss.id, transferItem, shortfall })

        // The serial numbers that did not arrive were moved to the
        // destination when the transfer shipped: they leave its stock as
        // lost, in the transaction of the loss, so none stays available.
        const missingSerialIds = line.missingSerialIds ?? []
        if (missingSerialIds.length > 0) {
          const atDestination = await tx.select({ id: itemSerialNumbers.id })
            .from(itemSerialNumbers)
            .where(and(
              eq(itemSerialNumbers.tenantId, session.user.tenantId),
              inArray(itemSerialNumbers.id, missingSerialIds),
              eq(itemSerialNumbers.warehouseId, transfer.toWarehouseId),
              eq(itemSerialNumbers.status, 'available'),
            ))
            .for('update')
          if (atDestination.length !== missingSerialIds.length) {
            throw new Error('VALIDATION:A missing serial number is no longer available at the destination')
          }
          await allocateSerials(scopeOf(session), tx, {
            tenantId: session.user.tenantId,
            serialNumberIds: missingSerialIds,
            newStatus: 'lost',
            referenceType: TRANSIT_LOSS_REFERENCE,
            referenceId: transfer.id,
            changedBy: userId,
            notes: shortfallReason,
          })
          // allocateSerials skips a serial its branch filter hides (the
          // destination re-parented since the transfer): the loss never
          // commits with a named serial still available.
          const marked = await tx.select({ id: itemSerialNumbers.id })
            .from(itemSerialNumbers)
            .where(and(
              eq(itemSerialNumbers.tenantId, session.user.tenantId),
              inArray(itemSerialNumbers.id, missingSerialIds),
              eq(itemSerialNumbers.status, 'lost'),
            ))
          if (marked.length !== missingSerialIds.length) {
            throw new Error('VALIDATION:A missing serial number is outside the branches you can change')
          }
        }
      }
    }

    // Written off at the unit cost the transfer posting itself uses.
    for (const { movementId, transferItem, shortfall } of losses) {
      const costPrice = parseFloat(transferItem.item?.costPrice || '0')
      if (costPrice <= 0) continue
      await postStockAdjustmentToGL(tx, session.user.tenantId, {
        adjustmentId: movementId,
        tenantId: session.user.tenantId,
        itemName: transferItem.item?.name || 'Item',
        quantityChange: -shortfall,
        costPrice,
        costCenterId: transfer.costCenterId || null,
        notes: `Transit loss on transfer ${transfer.transferNo}: ${shortfallReason}`,
      })
    }

    return updated
  })

  // STW-6: Log status change
  await logStatusChange(db, session.user.tenantId, userId, 'stock_transfer', transfer.id,
    'in_transit', 'completed')

  // Post stock transfer to GL (its configuration was checked before the receipt)
  const glItems = transfer.items.map((ti: { item?: { name?: string; costPrice?: string }; quantity: string }) => ({
    itemName: ti.item?.name || 'Item',
    quantity: parseFloat(ti.quantity),
    costPrice: parseFloat(ti.item?.costPrice || '0'),
  })).filter((i: { costPrice: number }) => i.costPrice > 0)

  if (glItems.length > 0) {
    await postStockTransferToGL(db, session.user.tenantId, {
      transferId: transfer.id,
      transferNo: transfer.transferNo,
      items: glItems,
      costCenterId: transfer.costCenterId || null,
    })
  }

  logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', transfer.id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', transfer.toWarehouseId, { branchIds: [transfer.toBranchId].filter(Boolean) })
  // WS-3: Broadcast specific item IDs (not 'all')
  for (const transferItem of transfer.items) {
    logAndBroadcast(session.user.tenantId, 'item', 'updated', transferItem.itemId, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
  }

  return NextResponse.json(result)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handleCancel(db: any, session: any, transfer: any, reason: string | undefined, userId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const permError = requirePermission({ user: session.user } as any, 'manageInventory')
  if (permError) return permError

  // Can cancel draft, pending_approval, approved, or in_transit transfers
  // Completed transfers cannot be cancelled (would require a reverse transfer)
  if (!['draft', 'pending_approval', 'approved', 'in_transit'].includes(transfer.status)) {
    return NextResponse.json({
      error: 'Cannot cancel completed transfers. Create a reverse transfer instead.'
    }, { status: 400 })
  }

  if (!reason) {
    return NextResponse.json({ error: 'Cancellation reason is required' }, { status: 400 })
  }

  // Station 1.9, K6: the cancellation touches the legs that actually change,
  // so the person has to be allowed to act in one of the two ends.
  requireAnyBranchAccess(scopeOf(session), transfer.fromBranchId, transfer.toBranchId)

  // Wrap all stock modifications in a transaction with FOR UPDATE locks
  const previousStatus = transfer.status
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updated = await db.transaction(async (tx: any) => {
    // Lock transfer row to prevent concurrent cancellation
    const [lockedTransfer] = await tx
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, transfer.id))
      .for('update')

    if (!lockedTransfer || !['draft', 'pending_approval', 'approved', 'in_transit'].includes(lockedTransfer.status)) {
      throw new Error('VALIDATION:Transfer can no longer be cancelled')
    }

    // Station 1.8 (K5): the cancellation touches the legs that actually
    // change. An approved transfer releases the reservation at the SOURCE; a
    // transfer in transit reverses the receipt at the DESTINATION and
    // restores the stock at the SOURCE. Only the legs that are posted are
    // checked, and every leg of the transfer is rolled back when one of them
    // conflicts.
    let sourceBranchId!: string
    let destinationBranchId!: string
    if (lockedTransfer.status === 'approved') {
      sourceBranchId = await resolveLegBranch(
        tx,
        session.user.tenantId,
        lockedTransfer.fromWarehouseId,
        lockedTransfer.fromBranchId,
        'source stock location',
        { historical: true }
      )
    }
    if (lockedTransfer.status === 'in_transit') {
      destinationBranchId = await resolveLegBranch(
        tx,
        session.user.tenantId,
        lockedTransfer.toWarehouseId,
        lockedTransfer.toBranchId,
        'destination stock location',
        { historical: true }
      )
      sourceBranchId = await resolveLegBranch(
        tx,
        session.user.tenantId,
        lockedTransfer.fromWarehouseId,
        lockedTransfer.fromBranchId,
        'source stock location',
        { historical: true }
      )
    }

    // 8G: If approved (not yet shipped), release reservedStock
    if (lockedTransfer.status === 'approved') {
      for (const item of transfer.items) {
        const transferQty = parseFloat(item.quantity)
        await tx.update(warehouseStock)
          .set({
            reservedStock: sql`GREATEST(0, ${warehouseStock.reservedStock} - ${transferQty})`,
            updatedAt: new Date(),
          })
          .where(and(
            eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.fromWarehouseId),
            eq(warehouseStock.itemId, item.itemId)
          ))
      }
    }

    // If in_transit, restore stock to source warehouse
    // STW-4: Also reverse any partial receipts from destination warehouse
    if (lockedTransfer.status === 'in_transit') {
      for (const item of transfer.items) {
        const transferQty = parseFloat(item.quantity)
        const receivedQty = parseFloat(item.receivedQuantity || '0')

        // STW-4: If any quantity was already received, reverse it from destination
        if (receivedQty > 0) {
          const [destStock] = await tx
            .select()
            .from(warehouseStock)
            .where(and(
              eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.toWarehouseId),
              eq(warehouseStock.itemId, item.itemId)
            ))
            .for('update')

          if (destStock) {
            await tx.update(warehouseStock)
              .set({
                currentStock: sql`GREATEST(0, ${warehouseStock.currentStock} - ${receivedQty})`,
                updatedAt: new Date(),
              })
              .where(eq(warehouseStock.id, destStock.id))

            // Record stock movement for destination reversal
            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId: session.user.tenantId,
              warehouseId: transfer.toWarehouseId,
              itemId: item.itemId,
              type: 'out',
              quantity: receivedQty.toString(),
              // Station 1.8: the goods leave the DESTINATION again, so the
              // movement carries the branch of the destination leg.
              branchId: destinationBranchId,
              referenceType: 'stock_transfer_cancelled',
              referenceId: transfer.id,
              notes: `Cancelled transfer - partially received stock reversed`,
              createdBy: userId,
            }))
          }
        }

        // Lock and get stock record in source warehouse
        const [sourceStock] = await tx
          .select()
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.tenantId, session.user.tenantId),
          eq(warehouseStock.warehouseId, transfer.fromWarehouseId),
            eq(warehouseStock.itemId, item.itemId)
          ))
          .for('update')

        if (sourceStock) {
          // Restore stock to source warehouse using SQL to prevent race
          await tx.update(warehouseStock)
            .set({
              currentStock: sql`${warehouseStock.currentStock} + ${transferQty}`,
              updatedAt: new Date(),
            })
            .where(eq(warehouseStock.id, sourceStock.id))
        } else {
          // Create stock record if it doesn't exist
          await tx.insert(warehouseStock).values({
            tenantId: session.user.tenantId,
            warehouseId: transfer.fromWarehouseId,
            itemId: item.itemId,
            currentStock: transferQty.toString(),
            minStock: '0',
          })
        }

        // Record stock movement (reversal)
        await tx.insert(stockMovements).values(stockMovementInsert({
          tenantId: session.user.tenantId,
          warehouseId: transfer.fromWarehouseId,
          itemId: item.itemId,
          type: 'in',
          quantity: transferQty.toString(),
          // Station 1.8: the goods come back to the SOURCE, so the movement
          // carries the branch of the source leg.
          branchId: sourceBranchId,
          referenceType: 'stock_transfer_cancelled',
          referenceId: transfer.id,
          notes: `Cancelled transfer - stock restored from ${transfer.toWarehouse?.name || 'destination'}`,
          createdBy: userId,
        }))

        // Serial number tracking: transfer serials back to source warehouse using stored IDs
        const storedSerialIds = item.serialNumberIds as string[] | null
        if (storedSerialIds?.length) {
          // Station 1.9b, review round 1 (Carbon finding 2): the serial
          // numbers sit in the DESTINATION stock location while the person who
          // cancels may be scoped to the SOURCE branch only. The reversal is
          // the write of the two documented ends of the transfer, so the scope
          // of the reversal is the pair of ends, never narrower than them.
          const callerScope = scopeOf(session)
          const reversalScope: BranchScope =
            callerScope.mode === 'company'
              ? callerScope
              : { mode: 'scoped', branchIds: [transfer.fromBranchId, transfer.toBranchId] }
          await transferSerials(reversalScope, tx, {
            tenantId: session.user.tenantId,
            serialNumberIds: storedSerialIds,
            toWarehouseId: transfer.fromWarehouseId,
            referenceType: 'stock_transfer_cancelled',
            referenceId: transfer.id,
            changedBy: userId,
            notes: `Transfer cancelled - serials returned to source`,
          })
        }
      }
    }

    const [cancelledTransfer] = await tx.update(stockTransfers)
      .set({
        status: 'cancelled',
        cancellationReason: reason,
        cancelledAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(stockTransfers.id, transfer.id))
      .returning()

    return cancelledTransfer
  })

  // STW-6: Log status change
  await logStatusChange(db, session.user.tenantId, userId, 'stock_transfer', transfer.id,
    previousStatus, 'cancelled', reason)

  logAndBroadcast(session.user.tenantId, 'stock-transfer', 'updated', transfer.id, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })

  // If we restored stock, broadcast that too
  if (transfer.status === 'in_transit') {
    logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', transfer.fromWarehouseId, { branchIds: [transfer.fromBranchId].filter(Boolean) })
    logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', transfer.toWarehouseId, { branchIds: [transfer.toBranchId].filter(Boolean) })
    // WS-3: Broadcast specific item IDs (not 'all')
    for (const item of transfer.items) {
      logAndBroadcast(session.user.tenantId, 'item', 'updated', item.itemId, { branchIds: [transfer.fromBranchId, transfer.toBranchId].filter(Boolean) })
    }
  }

  return NextResponse.json(updated)
}
