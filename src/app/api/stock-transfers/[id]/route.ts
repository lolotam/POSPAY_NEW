import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { stockTransfers, stockTransferItems, warehouseStock, stockMovements, warehouses, items as itemsTable, itemSerialNumbers } from '@/lib/db/schema'
import { eq, and, inArray, asc } from 'drizzle-orm'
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
import { formatBaseQuantity, parseBaseQuantityText } from '@/lib/uom/quantity'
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
        where: and(
          eq(stockTransfers.tenantId, session.user.tenantId),
          eq(stockTransfers.id, id)
        ),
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
        where: and(
          eq(stockTransfers.tenantId, session.user.tenantId),
          eq(stockTransfers.id, id)
        ),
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
              .where(and(eq(stockTransfers.tenantId, session.user.tenantId), eq(stockTransfers.id, id)))
          }

          // Update items if provided (atomic delete+insert in transaction)
          if (updatedItems) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            await db.transaction(async (tx: any) => {
              // Delete existing items
              await tx.delete(stockTransferItems).where(and(
                eq(stockTransferItems.tenantId, session.user.tenantId),
                eq(stockTransferItems.transferId, id)
              ))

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
            where: and(eq(stockTransfers.tenantId, session.user.tenantId), eq(stockTransfers.id, id)),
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
        where: and(eq(stockTransfers.tenantId, session!.user.tenantId), eq(stockTransfers.id, id)),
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
      await db.delete(stockTransferItems).where(and(
        eq(stockTransferItems.tenantId, session!.user.tenantId),
        eq(stockTransferItems.transferId, id)
      ))

      // Delete transfer
      await db.delete(stockTransfers).where(and(
        eq(stockTransfers.tenantId, session!.user.tenantId),
        eq(stockTransfers.id, id)
      ))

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

// ─── Deterministic readers and locks of a transfer (T029) ───────────────────
//
// `docs/pospay/LOCK_ORDER.md` gives the order every writer of the stock
// keeps: the transfer itself (slot 4), the items (11a), the stock rows (11c),
// the serial numbers (11d), and only then the writes (12) and the ledger
// (13). Every group is locked in ONE statement in ascending order of its
// key, so two legs of two transfers never wait on each other in opposite
// directions, and every statement names the tenant.

const ZERO_MILLS = BigInt(0)

/** A line of a transfer as it is stored. */
type TransferLineRow = typeof stockTransferItems.$inferSelect

/** An item row as the legs of a transfer lock and read it (11a). */
interface LockedTransferItem {
  id: string
  name: string
  costPrice: string | null
  trackSerialNumbers: boolean | null
}

/** A stock row as the legs of a transfer lock and read it (11c). */
type LockedTransferStock = Pick<
  typeof warehouseStock.$inferSelect,
  'id' | 'itemId' | 'warehouseId' | 'currentStock' | 'reservedStock'
>

/** The locks of the inventory a leg of a transfer touches, and the rows they read. */
interface TransferInventoryLocks {
  /** The item rows, keyed by item id in lower case. */
  itemsById: Map<string, LockedTransferItem>
  /** The stock rows by item id (lower case), then by stock location. */
  stockByItemId: Map<string, Map<string, LockedTransferStock>>
}

/** Code-unit order: the order of every deterministic reader of a transfer. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/** The distinct ids of a list in lower case, in ascending order. */
function sortedUniqueIds(ids: ReadonlyArray<string | null | undefined>): string[] {
  const unique = new Set<string>()
  for (const id of ids) {
    if (typeof id === 'string' && id.length > 0) unique.add(id.toLowerCase())
  }
  return Array.from(unique).sort(compareText)
}

/** A stored quantity as exact thousandths. */
function storedMills(value: string | number | null | undefined): bigint {
  return parseBaseQuantityText(value ?? '0', { allowNegative: true }).mills
}

/** A quantity in thousandths as the float the answers of this route have always shown. */
function quantityNumber(mills: bigint): number {
  return Number(mills) / 1000
}

/** The demand of the lines of a transfer by item, in exact thousandths: the lines of one item are one demand. */
function requestedMillsByItem(lines: ReadonlyArray<TransferLineRow>): Map<string, bigint> {
  const requested = new Map<string, bigint>()
  for (const line of lines) {
    const key = line.itemId.toLowerCase()
    requested.set(key, (requested.get(key) ?? ZERO_MILLS) + storedMills(line.quantity))
  }
  return requested
}

/** The serial numbers a line shipped, as the shipment stored them. */
function shippedSerialIdsOf(line: TransferLineRow): string[] {
  return Array.isArray(line.serialNumberIds)
    ? line.serialNumberIds.filter((id): id is string => typeof id === 'string')
    : []
}

/** The transfer itself, locked (slot 4) before anything of it is read or written. */
async function lockTransferRow(
  tx: TenantDb,
  tenantId: string,
  transferId: string,
): Promise<typeof stockTransfers.$inferSelect | null> {
  const [row] = await tx.select().from(stockTransfers)
    .where(and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.id, transferId)))
    .for('update')
  return row ?? null
}

/** The lines of a transfer in ascending order of their id, read on the transaction of the caller. */
async function readTransferLines(tx: TenantDb, tenantId: string, transferId: string): Promise<TransferLineRow[]> {
  return tx.select().from(stockTransferItems)
    .where(and(
      eq(stockTransferItems.tenantId, tenantId),
      eq(stockTransferItems.transferId, transferId),
    ))
    .orderBy(asc(stockTransferItems.id))
}

/**
 * Takes the locks the inventory of a transfer needs, in the order of T029,
 * and reads the rows they lock: the items (11a) in ascending order of their
 * id, then their stock rows (11c) in ascending order of item and stock
 * location. Both stock locations of a transfer in transit are locked in one
 * statement.
 *
 * The rows are handed back as they were read. A leg that writes a stock row
 * keeps its entry current, so the next line of the same item reads what the
 * previous one left.
 */
async function lockTransferInventory(
  tx: TenantDb,
  tenantId: string,
  itemIds: readonly string[],
  warehouseIds: readonly string[],
): Promise<TransferInventoryLocks> {
  const itemsById = new Map<string, LockedTransferItem>()
  const stockByItemId = new Map<string, Map<string, LockedTransferStock>>()
  if (itemIds.length === 0) return { itemsById, stockByItemId }

  const lockedItems: LockedTransferItem[] = await tx
    .select({
      id: itemsTable.id,
      name: itemsTable.name,
      costPrice: itemsTable.costPrice,
      trackSerialNumbers: itemsTable.trackSerialNumbers,
    })
    .from(itemsTable)
    .where(and(eq(itemsTable.tenantId, tenantId), inArray(itemsTable.id, itemIds)))
    .orderBy(itemsTable.id)
    .for('update')
  for (const item of lockedItems) itemsById.set(item.id.toLowerCase(), item)

  const lockedStock: LockedTransferStock[] = await tx
    .select({
      id: warehouseStock.id,
      itemId: warehouseStock.itemId,
      warehouseId: warehouseStock.warehouseId,
      currentStock: warehouseStock.currentStock,
      reservedStock: warehouseStock.reservedStock,
    })
    .from(warehouseStock)
    .where(and(
      eq(warehouseStock.tenantId, tenantId),
      inArray(warehouseStock.itemId, itemIds),
      warehouseIds.length === 1
        ? eq(warehouseStock.warehouseId, warehouseIds[0])
        : inArray(warehouseStock.warehouseId, warehouseIds),
    ))
    .orderBy(warehouseStock.itemId, warehouseStock.warehouseId)
    .for('update')
  for (const row of lockedStock) {
    const key = row.itemId.toLowerCase()
    const byWarehouse = stockByItemId.get(key) ?? new Map<string, LockedTransferStock>()
    byWarehouse.set(row.warehouseId, row)
    stockByItemId.set(key, byWarehouse)
  }

  return { itemsById, stockByItemId }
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

  const tenantId: string = session.user.tenantId

  // Wrap in transaction with FOR UPDATE locks to prevent race conditions
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    const handle: TenantDb = tx

    // 4: the transfer is locked first, and its status is read under that
    // lock, then its lines again.
    const lockedTransfer = await lockTransferRow(handle, tenantId, transfer.id)
    if (!lockedTransfer || lockedTransfer.status !== 'draft') {
      throw new Error('VALIDATION:Transfer is no longer in draft status')
    }
    const lines = await readTransferLines(handle, tenantId, lockedTransfer.id)

    // 11a, then 11c: the items, then the stock rows of the source location.
    const { itemsById, stockByItemId } = await lockTransferInventory(
      handle,
      tenantId,
      sortedUniqueIds(lines.map((line) => line.itemId)),
      [lockedTransfer.fromWarehouseId],
    )

    // Validate stock availability with those locks: what the source has left
    // after its reservations covers every line of the item, netted line by
    // line in exact thousandths.
    const availableByItemId = new Map<string, bigint>()
    for (const line of lines) {
      const key = line.itemId.toLowerCase()
      const stock = stockByItemId.get(key)?.get(lockedTransfer.fromWarehouseId)
      let available = availableByItemId.get(key)
      if (available === undefined) {
        available = (stock ? storedMills(stock.currentStock) : ZERO_MILLS)
          - (stock ? storedMills(stock.reservedStock) : ZERO_MILLS)
      }
      const requested = storedMills(line.quantity)

      // Check available stock (current - already reserved)
      if (available < requested) {
        throw new Error(`VALIDATION:Insufficient stock for ${itemsById.get(key)?.name || 'item'}. Available: ${Number(quantityNumber(available).toFixed(3))}, Requested: ${quantityNumber(requested)}`)
      }
      availableByItemId.set(key, available - requested)
    }

    const [updated] = await tx.update(stockTransfers)
      .set({ status: 'pending_approval', updatedAt: new Date() })
      .where(and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.id, lockedTransfer.id)))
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

  const tenantId: string = session.user.tenantId

  // Wrap in transaction to ensure atomicity of approval + reservation
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    const handle: TenantDb = tx

    // 4: Lock transfer to prevent concurrent approval, and read its status
    // under that lock, then its lines again.
    const lockedTransfer = await lockTransferRow(handle, tenantId, transfer.id)
    if (!lockedTransfer || lockedTransfer.status !== 'pending_approval') {
      throw new Error('VALIDATION:Transfer is no longer pending approval')
    }
    const lines = await readTransferLines(handle, tenantId, lockedTransfer.id)

    // Station 1.8 (K5): the approval reserves the stock at the SOURCE, so
    // the source leg is the leg that has to be checked.
    await resolveLegBranch(
      tx,
      tenantId,
      lockedTransfer.fromWarehouseId,
      lockedTransfer.fromBranchId,
      'source stock location'
    )

    // STW-7: Re-validate warehouses are still active
    const fromWarehouse = await tx.query.warehouses.findFirst({
      where: and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.id, lockedTransfer.fromWarehouseId),
        eq(warehouses.isActive, true),
      ),
    })
    if (!fromWarehouse) {
      throw new Error('VALIDATION:Source warehouse is no longer active')
    }

    const toWarehouse = await tx.query.warehouses.findFirst({
      where: and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.id, lockedTransfer.toWarehouseId),
        eq(warehouses.isActive, true),
      ),
    })
    if (!toWarehouse) {
      throw new Error('VALIDATION:Destination warehouse is no longer active')
    }

    // 11a, then 11c: the items, then the stock rows of the source location,
    // before the first write.
    const { stockByItemId } = await lockTransferInventory(
      handle,
      tenantId,
      sortedUniqueIds(lines.map((line) => line.itemId)),
      [lockedTransfer.fromWarehouseId],
    )

    const [approved] = await tx.update(stockTransfers)
      .set({
        status: 'approved',
        approvedBy: userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.id, lockedTransfer.id)))
      .returning()

    // 8G: Increment reservedStock on source warehouse. The lines of one item
    // are reserved together, as exact text.
    for (const [key, requested] of requestedMillsByItem(lines)) {
      const stock = stockByItemId.get(key)?.get(lockedTransfer.fromWarehouseId)
      if (!stock) continue
      await tx.update(warehouseStock)
        .set({
          reservedStock: formatBaseQuantity(storedMills(stock.reservedStock) + requested),
          updatedAt: new Date(),
        })
        .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, stock.id)))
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
    .where(and(
      eq(stockTransfers.tenantId, session.user.tenantId),
      eq(stockTransfers.id, transfer.id),
      eq(stockTransfers.status, 'pending_approval')
    ))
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

  const tenantId: string = session.user.tenantId

  // Issue #63: Wrap ship in transaction with FOR UPDATE locks
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    const handle: TenantDb = tx

    // 4: the transfer is locked first, and its status is read under that
    // lock, then its lines are read again.
    const lockedTransfer = await lockTransferRow(handle, tenantId, transfer.id)
    if (!lockedTransfer || lockedTransfer.status !== 'approved') {
      throw new Error('VALIDATION:Transfer is no longer approved')
    }
    const lines = await readTransferLines(handle, tenantId, lockedTransfer.id)

    // STW-7: Re-validate warehouses are still active
    const fromWarehouse = await tx.query.warehouses.findFirst({
      where: and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.id, lockedTransfer.fromWarehouseId),
        eq(warehouses.isActive, true),
      ),
    })
    if (!fromWarehouse) {
      throw new Error('VALIDATION:Source warehouse is no longer active')
    }

    const toWarehouse = await tx.query.warehouses.findFirst({
      where: and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.id, lockedTransfer.toWarehouseId),
        eq(warehouses.isActive, true),
      ),
    })
    if (!toWarehouse) {
      throw new Error('VALIDATION:Destination warehouse is no longer active')
    }

    // Station 1.8: the goods leave the SOURCE, so the source leg is the leg
    // that has to be checked and that stamps the movement.
    const sourceBranchId = await resolveLegBranch(
      tx,
      tenantId,
      lockedTransfer.fromWarehouseId,
      lockedTransfer.fromBranchId,
      'source stock location'
    )

    // Station 1.9, K6: the shipment is the leg of the source, so the branch
    // of the source has to be inside the scope of the person.
    requireBranchAccess(scopeOf(session), sourceBranchId)

    // 11a, then 11c: the items, then the stock rows of the source location,
    // before the first write.
    const itemIds = sortedUniqueIds(lines.map((line) => line.itemId))
    const { itemsById, stockByItemId } = await lockTransferInventory(
      handle,
      tenantId,
      itemIds,
      [lockedTransfer.fromWarehouseId],
    )

    // Validate stock availability under those locks: every line of an item is
    // netted against what the source location holds, line by line, in exact
    // thousandths. The reading of each line is kept for its write.
    const runningMills = (readings: Map<string, bigint>, key: string, first: () => bigint): bigint => {
      const known = readings.get(key)
      if (known !== undefined) return known
      const value = first()
      readings.set(key, value)
      return value
    }
    const currentByItemId = new Map<string, bigint>()
    const reservedByItemId = new Map<string, bigint>()
    const shipmentByLineId = new Map<string, { requested: bigint; currentAfter: bigint; reservedAfter: bigint }>()
    for (const line of lines) {
      const key = line.itemId.toLowerCase()
      const stock = stockByItemId.get(key)?.get(lockedTransfer.fromWarehouseId)
      const current = runningMills(currentByItemId, key, () => (stock ? storedMills(stock.currentStock) : ZERO_MILLS))
      const reserved = runningMills(reservedByItemId, key, () => (stock ? storedMills(stock.reservedStock) : ZERO_MILLS))
      const requested = storedMills(line.quantity)

      if (current < requested) {
        throw new Error(`VALIDATION:Insufficient stock for ${itemsById.get(key)?.name || 'item'}. Available: ${quantityNumber(current)}, Requested: ${quantityNumber(requested)}`)
      }

      // 8G: the shipment releases the reservation of what it moves.
      const reservedAfter = reserved - requested
      currentByItemId.set(key, current - requested)
      reservedByItemId.set(key, reservedAfter)
      shipmentByLineId.set(line.id, { requested, currentAfter: current - requested, reservedAfter })
    }

    // 11d: the serial numbers the shipment moves, for every serialised item
    // in ascending order of item: the available ones at the source, in
    // ascending order of their id. The lines of one item take disjoint slices
    // of that reading, so no serial number moves twice.
    const serialsByLineId = new Map<string, string[]>()
    for (const key of itemIds) {
      if (!itemsById.get(key)?.trackSerialNumbers) continue
      const itemLines = lines.filter((line) => line.itemId.toLowerCase() === key)
      const totalNeeded = itemLines.reduce(
        (sum, line) => sum + Math.ceil(quantityNumber(storedMills(line.quantity))),
        0,
      )
      if (totalNeeded <= 0) continue
      const availableSerials: Array<{ id: string }> = await handle.select({ id: itemSerialNumbers.id })
        .from(itemSerialNumbers)
        .where(and(
          eq(itemSerialNumbers.tenantId, tenantId),
          eq(itemSerialNumbers.itemId, key),
          eq(itemSerialNumbers.warehouseId, lockedTransfer.fromWarehouseId),
          eq(itemSerialNumbers.status, 'available'),
        ))
        .orderBy(itemSerialNumbers.id)
        .limit(totalNeeded)
        .for('update')

      let cursor = 0
      for (const line of itemLines) {
        const count = Math.ceil(quantityNumber(storedMills(line.quantity)))
        const picked = availableSerials.slice(cursor, cursor + count).map((row) => row.id)
        cursor += count
        if (picked.length > 0) serialsByLineId.set(line.id, picked)
      }
    }

    // 12: the stock, the movements, the serial numbers and the lines.
    for (const line of lines) {
      const key = line.itemId.toLowerCase()
      const shipment = shipmentByLineId.get(line.id)!
      const stock = stockByItemId.get(key)?.get(lockedTransfer.fromWarehouseId)

      // Update stock and release reservation (8G), as exact text
      if (stock) {
        await tx.update(warehouseStock)
          .set({
            currentStock: formatBaseQuantity(shipment.currentAfter),
            reservedStock: formatBaseQuantity(shipment.reservedAfter > ZERO_MILLS ? shipment.reservedAfter : ZERO_MILLS),
            updatedAt: new Date(),
          })
          .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, stock.id)))
      }

      // Record stock movement
      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId,
        warehouseId: lockedTransfer.fromWarehouseId,
        itemId: line.itemId,
        type: 'out',
        quantity: formatBaseQuantity(shipment.requested),
        // Station 1.8: the goods leave the SOURCE, so the movement carries
        // the branch of the source leg.
        branchId: sourceBranchId,
        referenceType: 'stock_transfer',
        referenceId: lockedTransfer.id,
        notes: `Transfer to ${transfer.toWarehouse?.name || 'another warehouse'}`,
        createdBy: userId,
      }))

      // Serial number tracking: transfer serials from source to destination warehouse
      const pickedSerialIds = serialsByLineId.get(line.id)
      if (pickedSerialIds && pickedSerialIds.length > 0) {
        await transferSerials(scopeOf(session), tx, {
          tenantId,
          serialNumberIds: pickedSerialIds,
          toWarehouseId: lockedTransfer.toWarehouseId,
          referenceType: 'stock_transfer',
          referenceId: lockedTransfer.id,
          changedBy: userId,
          notes: `Transfer to ${transfer.toWarehouse?.name || 'destination warehouse'}`,
        })

        // Persist picked serial IDs on the transfer item
        await tx.update(stockTransferItems)
          .set({ serialNumberIds: pickedSerialIds })
          .where(and(eq(stockTransferItems.tenantId, tenantId), eq(stockTransferItems.id, line.id)))
      }
    }

    const [updated] = await tx.update(stockTransfers)
      .set({
        status: 'in_transit',
        shippedAt: new Date(),
        shippedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.id, lockedTransfer.id)))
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
  // The ship moves ceil(quantity) serials, so a fractional line carries one
  // serial more than its whole units and no count of names can say which
  // part arrived: a short receipt of such a line is refused, as before.
  if (line.shippedMilli % 1000 !== 0 || line.receivedMilli % 1000 !== 0) {
    return { error: 'A serial-tracked line with a fractional quantity cannot be received short', code: 'SERIAL_SHORTFALL_MISMATCH' }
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

  const tenantId: string = session.user.tenantId

  // Issue #64: Wrap receive in transaction with FOR UPDATE locks
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await db.transaction(async (tx: any) => {
    const handle: TenantDb = tx

    // 4: the transfer is locked first, and its status is read under that
    // lock, before anything of it is read or written.
    const lockedTransfer = await lockTransferRow(handle, tenantId, transfer.id)
    if (!lockedTransfer || lockedTransfer.status !== 'in_transit') {
      throw new Error('VALIDATION:Transfer is no longer in transit')
    }

    // Claim the transfer first: only one receipt can move it out of
    // in_transit, so a retry, a double click or a concurrent request never
    // credits the destination twice. This conditional update is the check
    // that counts.
    const [updated] = await tx.update(stockTransfers)
      .set({
        status: 'completed',
        receivedAt: new Date(),
        receivedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(
        eq(stockTransfers.tenantId, tenantId),
        eq(stockTransfers.id, lockedTransfer.id),
        eq(stockTransfers.status, 'in_transit'),
      ))
      .returning()
    if (!updated) {
      throw new Error('VALIDATION:Transfer is no longer in transit')
    }

    // The lines are read again under the lock, in ascending order of their
    // id, and the receipt is resolved once more on that reading: what was
    // checked before the transaction is checked on what will be written.
    const lines = await readTransferLines(handle, tenantId, lockedTransfer.id)
    const lockedReceipt = resolveReceipt(lines, receivedItems)
    if (typeof lockedReceipt === 'string') {
      throw new Error(`VALIDATION:${lockedReceipt}`)
    }
    for (const line of lines) {
      const readBefore = transfer.items.find((entry: { id: string }) => entry.id === line.id)
      const refusal = missingSerialsRefusal({ ...line, item: readBefore?.item }, lockedReceipt.get(line.id)!)
      if (refusal) throw new Error(`VALIDATION:${refusal.error}`)
    }

    // STW-7: Re-validate warehouses are still active
    const fromWarehouse = await tx.query.warehouses.findFirst({
      where: and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.id, lockedTransfer.fromWarehouseId),
        eq(warehouses.isActive, true),
      ),
    })
    if (!fromWarehouse) {
      throw new Error('VALIDATION:Source warehouse is no longer active')
    }

    const toWarehouse = await tx.query.warehouses.findFirst({
      where: and(
        eq(warehouses.tenantId, tenantId),
        eq(warehouses.id, lockedTransfer.toWarehouseId),
        eq(warehouses.isActive, true),
      ),
    })
    if (!toWarehouse) {
      throw new Error('VALIDATION:Destination warehouse is no longer active')
    }

    // Station 1.8: the goods arrive at the DESTINATION, so the destination leg
    // is the leg that has to be checked and that stamps the movement.
    const destinationBranchId = await resolveLegBranch(
      tx,
      tenantId,
      lockedTransfer.toWarehouseId,
      lockedTransfer.toBranchId,
      'destination stock location',
      { historical: true }
    )

    // Station 1.9, K6: the receipt is the leg of the destination, so the
    // branch of the destination has to be inside the scope of the person.
    requireBranchAccess(scopeOf(session), destinationBranchId)

    // 11a, then 11c: the items, then the stock rows of the destination
    // location, before the first write.
    const itemIds = sortedUniqueIds(lines.map((line) => line.itemId))
    const { itemsById, stockByItemId } = await lockTransferInventory(
      handle,
      tenantId,
      itemIds,
      [lockedTransfer.toWarehouseId],
    )

    // STW-2: Validate received quantity doesn't exceed transferred, for
    // every line before the first of them is written.
    for (const line of lines) {
      const received = lockedReceipt.get(line.id)!
      if (received.receivedMilli > received.shippedMilli) {
        throw new Error(`VALIDATION:Cannot receive ${quantityNumber(BigInt(received.receivedMilli))} of ${itemsById.get(line.itemId.toLowerCase())?.name || 'item'} when only ${quantityNumber(BigInt(received.shippedMilli))} was transferred`)
      }
    }

    // The serial numbers the short lines name as the ones that did not arrive.
    const missingSerialsByLineId = new Map<string, string[]>()
    for (const line of lines) {
      const received = lockedReceipt.get(line.id)!
      const named = received.missingSerialIds ?? []
      if (received.receivedMilli < received.shippedMilli && named.length > 0) {
        missingSerialsByLineId.set(line.id, named)
      }
    }

    // 11d: every serial number named as missing, locked in ONE statement in
    // ascending order of their id, and verified: each one is still available
    // at the destination.
    const missingSerialIds = sortedUniqueIds([...missingSerialsByLineId.values()].flat())
    if (missingSerialIds.length > 0) {
      const atDestination: Array<{ id: string }> = await handle.select({ id: itemSerialNumbers.id })
        .from(itemSerialNumbers)
        .where(and(
          eq(itemSerialNumbers.tenantId, tenantId),
          inArray(itemSerialNumbers.id, missingSerialIds),
          eq(itemSerialNumbers.warehouseId, lockedTransfer.toWarehouseId),
          eq(itemSerialNumbers.status, 'available'),
        ))
        .orderBy(itemSerialNumbers.id)
        .for('update')
      if (atDestination.length !== missingSerialIds.length) {
        throw new Error('VALIDATION:A missing serial number is no longer available at the destination')
      }
    }

    // The write-offs are posted after every line has its stock and movements,
    // so two receipts never wait on each other between stock rows and GL rows.
    const losses: { movementId: string; itemName: string; costPrice: number; shortfallMills: bigint }[] = []

    // 12: the lines, the stock, the movements and the serial numbers.
    for (const line of lines) {
      const key = line.itemId.toLowerCase()
      const received = lockedReceipt.get(line.id)!

      // Update received quantity on transfer item
      await tx.update(stockTransferItems)
        .set({ receivedQuantity: formatBaseQuantity(BigInt(received.receivedMilli)) })
        .where(and(eq(stockTransferItems.tenantId, tenantId), eq(stockTransferItems.id, line.id)))

      // The stock record in the destination warehouse (locked above, 11c):
      // what arrived is added, as exact text.
      const destStock = stockByItemId.get(key)?.get(lockedTransfer.toWarehouseId)
      if (destStock) {
        const currentStock = formatBaseQuantity(storedMills(destStock.currentStock) + BigInt(received.receivedMilli))
        await tx.update(warehouseStock)
          .set({ currentStock, updatedAt: new Date() })
          .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, destStock.id)))
        // The reading of the lock stays current for the next line of the same item.
        destStock.currentStock = currentStock
      } else {
        // Create new stock record
        const [created] = await tx.insert(warehouseStock).values({
          tenantId,
          warehouseId: lockedTransfer.toWarehouseId,
          itemId: line.itemId,
          currentStock: formatBaseQuantity(BigInt(received.receivedMilli)),
          minStock: '0',
        }).returning({
          id: warehouseStock.id,
          itemId: warehouseStock.itemId,
          warehouseId: warehouseStock.warehouseId,
          currentStock: warehouseStock.currentStock,
          reservedStock: warehouseStock.reservedStock,
        })
        // A later line of the same item adds to this record.
        if (created) {
          const byWarehouse = stockByItemId.get(key) ?? new Map<string, LockedTransferStock>()
          byWarehouse.set(created.warehouseId, created)
          stockByItemId.set(key, byWarehouse)
        }
      }

      // Record stock movement
      await tx.insert(stockMovements).values(stockMovementInsert({
        tenantId,
        warehouseId: lockedTransfer.toWarehouseId,
        itemId: line.itemId,
        type: 'in',
        // The full shipped quantity arrives at the destination on paper; a
        // shortfall leaves again below as a transit loss, so the movements of
        // the destination add up to what it actually holds.
        quantity: formatBaseQuantity(BigInt(received.shippedMilli)),
        // Station 1.8: the goods arrive at the DESTINATION, so the movement
        // carries the branch of the destination leg.
        branchId: destinationBranchId,
        referenceType: 'stock_transfer',
        referenceId: lockedTransfer.id,
        notes: `Transfer from ${transfer.fromWarehouse?.name || 'another warehouse'}`,
        createdBy: userId,
      }))

      const shortfallMilli = received.shippedMilli - received.receivedMilli
      if (shortfallMilli > 0) {
        const [loss] = await tx.insert(stockMovements).values(stockMovementInsert({
          tenantId,
          warehouseId: lockedTransfer.toWarehouseId,
          itemId: line.itemId,
          type: 'adjustment',
          quantity: formatBaseQuantity(-BigInt(shortfallMilli)),
          branchId: destinationBranchId,
          referenceType: TRANSIT_LOSS_REFERENCE,
          referenceId: lockedTransfer.id,
          notes: shortfallReason,
          createdBy: userId,
        })).returning()

        const item = itemsById.get(key)
        losses.push({
          movementId: loss.id,
          itemName: item?.name || 'Item',
          costPrice: parseFloat(item?.costPrice || '0'),
          shortfallMills: BigInt(shortfallMilli),
        })

        // The serial numbers that did not arrive were moved to the
        // destination when the transfer shipped: they leave its stock as
        // lost, in the transaction of the loss, so none stays available.
        const namedMissing = missingSerialsByLineId.get(line.id)
        if (namedMissing && namedMissing.length > 0) {
          await allocateSerials(scopeOf(session), tx, {
            tenantId,
            serialNumberIds: namedMissing,
            newStatus: 'lost',
            referenceType: TRANSIT_LOSS_REFERENCE,
            referenceId: lockedTransfer.id,
            changedBy: userId,
            notes: shortfallReason,
          })
          // allocateSerials skips a serial its branch filter hides (the
          // destination re-parented since the transfer): the loss never
          // commits with a named serial still available.
          const marked: Array<{ id: string }> = await handle.select({ id: itemSerialNumbers.id })
            .from(itemSerialNumbers)
            .where(and(
              eq(itemSerialNumbers.tenantId, tenantId),
              inArray(itemSerialNumbers.id, namedMissing),
              eq(itemSerialNumbers.status, 'lost'),
            ))
          if (marked.length !== namedMissing.length) {
            throw new Error('VALIDATION:A missing serial number is outside the branches you can change')
          }
        }
      }
    }

    // 13: Written off at the unit cost the transfer posting itself uses.
    for (const loss of losses) {
      if (loss.costPrice <= 0) continue
      await postStockAdjustmentToGL(tx, tenantId, {
        adjustmentId: loss.movementId,
        tenantId,
        itemName: loss.itemName,
        quantityChange: -quantityNumber(loss.shortfallMills),
        costPrice: loss.costPrice,
        costCenterId: transfer.costCenterId || null,
        notes: `Transit loss on transfer ${lockedTransfer.transferNo}: ${shortfallReason}`,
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

  const tenantId: string = session.user.tenantId

  // Wrap all stock modifications in a transaction with FOR UPDATE locks
  const previousStatus = transfer.status
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updated = await db.transaction(async (tx: any) => {
    const handle: TenantDb = tx

    // 4: Lock transfer row to prevent concurrent cancellation, then read
    // its lines again under that lock.
    const lockedTransfer = await lockTransferRow(handle, tenantId, transfer.id)
    if (!lockedTransfer || !['draft', 'pending_approval', 'approved', 'in_transit'].includes(lockedTransfer.status)) {
      throw new Error('VALIDATION:Transfer can no longer be cancelled')
    }

    const lines = await readTransferLines(handle, tenantId, lockedTransfer.id)
    const itemIds = sortedUniqueIds(lines.map((line) => line.itemId))

    // Station 1.8 (K5): the cancellation touches the legs that actually
    // change. An approved transfer releases the reservation at the SOURCE; a
    // transfer in transit reverses the receipt at the DESTINATION and
    // restores the stock at the SOURCE. Only the legs that are posted are
    // checked, and every leg of the transfer is rolled back when one of them
    // conflicts.
    const legSource = () => resolveLegBranch(
      tx,
      tenantId,
      lockedTransfer.fromWarehouseId,
      lockedTransfer.fromBranchId,
      'source stock location',
      { historical: true }
    )
    const legDestination = () => resolveLegBranch(
      tx,
      tenantId,
      lockedTransfer.toWarehouseId,
      lockedTransfer.toBranchId,
      'destination stock location',
      { historical: true }
    )
    let sourceBranchId!: string
    let destinationBranchId!: string
    if (lockedTransfer.status === 'approved') {
      sourceBranchId = await legSource()
    }
    if (lockedTransfer.status === 'in_transit') {
      // The resolver locks a stock location FOR SHARE, so the two stock
      // locations of a transfer in transit are read in ascending order of
      // their id, like every other lock of T029.
      const sourceFirst = lockedTransfer.fromWarehouseId < lockedTransfer.toWarehouseId
      sourceBranchId = sourceFirst ? await legSource() : ''
      destinationBranchId = await legDestination()
      if (!sourceFirst) sourceBranchId = await legSource()
    }

    // 11a, then 11c: the items, then the stock rows of the legs that change,
    // before the first write. A transfer in transit takes BOTH stock
    // locations in one statement, in ascending order of stock location. A
    // draft or a pending transfer moves no stock and locks none.
    const stockWarehouses = lockedTransfer.status === 'in_transit'
      ? [lockedTransfer.fromWarehouseId, lockedTransfer.toWarehouseId].sort(compareText)
      : lockedTransfer.status === 'approved'
        ? [lockedTransfer.fromWarehouseId]
        : []
    const stockByItemId = stockWarehouses.length > 0 && itemIds.length > 0
      ? (await lockTransferInventory(handle, tenantId, itemIds, stockWarehouses)).stockByItemId
      : new Map<string, Map<string, LockedTransferStock>>()

    // 8G: If approved (not yet shipped), release reservedStock. The lines of
    // one item are released together, as exact text.
    if (lockedTransfer.status === 'approved') {
      for (const [key, requested] of requestedMillsByItem(lines)) {
        const stock = stockByItemId.get(key)?.get(lockedTransfer.fromWarehouseId)
        if (!stock) continue
        const released = storedMills(stock.reservedStock) - requested
        await tx.update(warehouseStock)
          .set({
            reservedStock: formatBaseQuantity(released > ZERO_MILLS ? released : ZERO_MILLS),
            updatedAt: new Date(),
          })
          .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, stock.id)))
      }
    }

    // If in_transit, restore stock to source warehouse
    // STW-4: Also reverse any partial receipts from destination warehouse
    if (lockedTransfer.status === 'in_transit') {
      // 11d: every serial number the shipment moved, locked in one statement
      // in ascending order of their id.
      const movedSerialIds = sortedUniqueIds(lines.flatMap(shippedSerialIdsOf))
      if (movedSerialIds.length > 0) {
        await handle.select({ id: itemSerialNumbers.id }).from(itemSerialNumbers)
          .where(and(
            eq(itemSerialNumbers.tenantId, tenantId),
            inArray(itemSerialNumbers.id, movedSerialIds),
          ))
          .orderBy(itemSerialNumbers.id)
          .for('update')
      }

      // 12: the stock, the movements and the serial numbers.
      for (const line of lines) {
        const key = line.itemId.toLowerCase()
        const transferMills = storedMills(line.quantity)
        const receivedMills = storedMills(line.receivedQuantity)

        // STW-4: If any quantity was already received, reverse it from destination
        if (receivedMills > ZERO_MILLS) {
          const destStock = stockByItemId.get(key)?.get(lockedTransfer.toWarehouseId)

          if (destStock) {
            const remainingMills = storedMills(destStock.currentStock) - receivedMills
            const currentStock = formatBaseQuantity(remainingMills > ZERO_MILLS ? remainingMills : ZERO_MILLS)
            await tx.update(warehouseStock)
              .set({ currentStock, updatedAt: new Date() })
              .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, destStock.id)))
            // The reading of the lock stays current for the next line of the same item.
            destStock.currentStock = currentStock

            // Record stock movement for destination reversal
            await tx.insert(stockMovements).values(stockMovementInsert({
              tenantId,
              warehouseId: lockedTransfer.toWarehouseId,
              itemId: line.itemId,
              type: 'out',
              quantity: formatBaseQuantity(receivedMills),
              // Station 1.8: the goods leave the DESTINATION again, so the
              // movement carries the branch of the destination leg.
              branchId: destinationBranchId,
              referenceType: 'stock_transfer_cancelled',
              referenceId: lockedTransfer.id,
              notes: `Cancelled transfer - partially received stock reversed`,
              createdBy: userId,
            }))
          }
        }

        // The stock record in source warehouse (locked above, 11c)
        const sourceStock = stockByItemId.get(key)?.get(lockedTransfer.fromWarehouseId)

        if (sourceStock) {
          // Restore stock to source warehouse, as exact text
          const currentStock = formatBaseQuantity(storedMills(sourceStock.currentStock) + transferMills)
          await tx.update(warehouseStock)
            .set({ currentStock, updatedAt: new Date() })
            .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.id, sourceStock.id)))
          // The reading of the lock stays current for the next line of the same item.
          sourceStock.currentStock = currentStock
        } else {
          // Create stock record if it doesn't exist
          const [created] = await tx.insert(warehouseStock).values({
            tenantId,
            warehouseId: lockedTransfer.fromWarehouseId,
            itemId: line.itemId,
            currentStock: formatBaseQuantity(transferMills),
            minStock: '0',
          }).returning({
            id: warehouseStock.id,
            itemId: warehouseStock.itemId,
            warehouseId: warehouseStock.warehouseId,
            currentStock: warehouseStock.currentStock,
            reservedStock: warehouseStock.reservedStock,
          })
          if (created) {
            const byWarehouse = stockByItemId.get(key) ?? new Map<string, LockedTransferStock>()
            byWarehouse.set(created.warehouseId, created)
            stockByItemId.set(key, byWarehouse)
          }
        }

        // Record stock movement (reversal)
        await tx.insert(stockMovements).values(stockMovementInsert({
          tenantId,
          warehouseId: lockedTransfer.fromWarehouseId,
          itemId: line.itemId,
          type: 'in',
          quantity: formatBaseQuantity(transferMills),
          // Station 1.8: the goods come back to the SOURCE, so the movement
          // carries the branch of the source leg.
          branchId: sourceBranchId,
          referenceType: 'stock_transfer_cancelled',
          referenceId: lockedTransfer.id,
          notes: `Cancelled transfer - stock restored from ${transfer.toWarehouse?.name || 'destination'}`,
          createdBy: userId,
        }))

        // Serial number tracking: transfer serials back to source warehouse using stored IDs
        const storedSerialIds = shippedSerialIdsOf(line)
        if (storedSerialIds.length > 0) {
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
            tenantId,
            serialNumberIds: storedSerialIds,
            toWarehouseId: lockedTransfer.fromWarehouseId,
            referenceType: 'stock_transfer_cancelled',
            referenceId: lockedTransfer.id,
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
      .where(and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.id, lockedTransfer.id)))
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
