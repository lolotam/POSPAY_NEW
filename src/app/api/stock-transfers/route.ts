import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withTenantTransaction } from '@/lib/db'
import { stockTransfers, stockTransferItems, warehouses, items, warehouseStock } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, or, inArray } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { stockTransfersListSchema, createStockTransferSchema } from '@/lib/validation/schemas/stock'
import { resolveBranch } from '@/lib/branches/operations'
import { stockTransferInsert } from '@/lib/branches/inserts'
import { nextYearlyCounterNumber } from '@/lib/db/document-number'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilterAny, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { findServiceItems, serviceItemResponse } from '@/lib/items/item-kind'
import { errorResponse } from '@/lib/errors/response'
import { AbortWrite } from '@/lib/idempotency/server'
import { parseBaseQuantityText } from '@/lib/uom/quantity'

/**
 * A requested quantity in thousandths: its decimal text rounded half away
 * from zero at three decimals, the way the numeric(12,3) column stores it.
 */
function requestedMills(quantity: number): bigint {
  if (!Number.isFinite(quantity)) return BigInt(0)
  const negative = quantity < 0
  const [wholeText, fractionText] = String(Math.abs(quantity)).split('.')
  if (!/^\d+$/.test(wholeText) || (fractionText !== undefined && !/^\d+$/.test(fractionText))) {
    // An exponent form (very small or very large): the float reading is exact enough there.
    return BigInt(Math.round(quantity * 1000))
  }
  const fraction = (fractionText ?? '').padEnd(4, '0')
  const thousandths = Number(fraction.slice(0, 3)) + (Number(fraction[3]) >= 5 ? 1 : 0)
  const mills = BigInt(wholeText) * BigInt(1000) + BigInt(thousandths)
  return negative ? -mills : mills
}

/** The distinct item ids of a request in lower case, in ascending order. */
function sortedUniqueIds(ids: ReadonlyArray<string>): string[] {
  const unique = new Set(ids.map((id) => id.toLowerCase()))
  return Array.from(unique).sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
}

// GET all stock transfers (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }

    const parsed = validateSearchParams(request, stockTransfersListSchema)
    if (!parsed.success) return parsed.response
    const { page, pageSize, search, all, status, warehouseId } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where conditions (tenantId filter handled by RLS)
      const conditions = []

      // Station 1.9b, B3: a transfer belongs to the branch it leaves from and
      // to the branch it goes to, so it is visible when ONE of the two ends is
      // inside the scope of the person. A company-wide person sees every
      // transfer: the filter is empty for them, so the answer stays exactly
      // the same as before.
      const scoped = branchFilterAny(scopeOf(session), stockTransfers.fromBranchId, stockTransfers.toBranchId)
      if (scoped) conditions.push(scoped)

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(ilike(stockTransfers.transferNo, `%${escaped}%`))
      }

      if (status) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const statuses = status.split(',') as any[]
        conditions.push(inArray(stockTransfers.status, statuses))
      }

      if (warehouseId) {
        conditions.push(or(
          eq(stockTransfers.fromWarehouseId, warehouseId),
          eq(stockTransfers.toWarehouseId, warehouseId)
        )!)
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(stockTransfers)
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)

      // Get results with related data
      const results = await db.query.stockTransfers.findMany({
        where: whereClause,
        with: {
          fromWarehouse: true,
          toWarehouse: true,
          requestedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          approvedByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            with: {
              item: true,
            }
          },
        },
        orderBy: [desc(stockTransfers.createdAt)],
        limit: all ? 1000 : pageSize,
        offset: all ? 0 : (page - 1) * pageSize,
      })

      if (all) {
        return NextResponse.json(results)
      }

      return NextResponse.json({
        data: results,
        pagination: { page, pageSize, total, totalPages },
      })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/stock-transfers', error)
    return errorResponse(
      request,
      { error: 'Failed to fetch stock transfers' },
      { status: 500, issue: { code: 'STOCK_TRANSFER_FETCH_FAILED' } }
    )
  }
}

// POST create new stock transfer
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } }
      )
    }
    const permError = requirePermission(session, 'manageInventory')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const parsed = await validateBody(request, createStockTransferSchema)
    if (!parsed.success) return parsed.response
    const { fromWarehouseId, toWarehouseId, items: transferItems, notes } = parsed.data

    // Execute with RLS tenant context in a transaction for atomicity
    return await withTenantTransaction(session, async (db) => {
      const tenantId = session.user.tenantId

      // Verify warehouses exist and belong to tenant (the tenant is named as
      // well, so the answer never relies on the policy alone, WSR-012)
      const fromWarehouse = await db.query.warehouses.findFirst({
        where: and(
          eq(warehouses.tenantId, tenantId),
          eq(warehouses.id, fromWarehouseId),
          eq(warehouses.isActive, true)
        ),
      })

      const toWarehouse = await db.query.warehouses.findFirst({
        where: and(
          eq(warehouses.tenantId, tenantId),
          eq(warehouses.id, toWarehouseId),
          eq(warehouses.isActive, true)
        ),
      })

      if (!fromWarehouse) {
        return errorResponse(
          request,
          { error: 'Source warehouse not found or inactive' },
          { status: 404, issue: { code: 'STOCK_TRANSFER_SOURCE_NOT_FOUND' } }
        )
      }

      if (!toWarehouse) {
        return errorResponse(
          request,
          { error: 'Destination warehouse not found or inactive' },
          { status: 404, issue: { code: 'STOCK_TRANSFER_DESTINATION_NOT_FOUND' } }
        )
      }

      // Station 1.8: a transfer has two ends and no single branch. Both ends
      // are resolved and locked FOR SHARE, so neither stock location can move
      // between this decision and the insert below. The two ends may sit on
      // the same branch: a transfer between two stock locations of one site
      // is valid.
      let transferEnds
      try {
        transferEnds = await resolveBranch(
          db,
          tenantId,
          {
            kind: 'transfer',
            fromWarehouseId,
            toWarehouseId,
          }
        )
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      if (transferEnds.kind !== 'transfer') {
        return errorResponse(
          request,
          { error: 'Invalid transfer source' },
          { status: 400, issue: { code: 'STOCK_TRANSFER_INVALID_SOURCE' } }
        )
      }

      // Validate the items themselves (the tenant is named in the query as
      // well). The service check of Salon 4.2 stays first: a service is
      // refused with 400 whatever the branch of the person is.
      const itemNames = new Map<string, string>()
      for (const item of transferItems) {
        // Check item exists
        const itemExists = await db.query.items.findFirst({
          where: and(eq(items.tenantId, tenantId), eq(items.id, item.itemId)),
        })

        if (!itemExists) {
          return errorResponse(
            request,
            { error: `Item ${item.itemId} not found` },
            {
              status: 404,
              issue: { code: 'STOCK_TRANSFER_ITEM_NOT_FOUND', params: { itemId: item.itemId } },
            }
          )
        }
        itemNames.set(item.itemId, itemExists.name)

        // Salon 4.2: services carry no stock.
        const serviceItems = await findServiceItems(db, session.user.tenantId, [item.itemId])
        if (serviceItems.length > 0) {
          return errorResponse(
            request,
            serviceItemResponse(
              `"${serviceItems[0].name}" is a service and cannot be moved between stock locations.`
            ),
            {
              status: 400,
              issue: { code: 'SERVICE_ITEM', params: { name: serviceItems[0].name } },
            }
          )
        }
      }

      // Station 1.9, K6: the transfer leaves the source, so the branch of the
      // source has to be inside the scope of the person. Station 1.9b, review
      // round 1 (Carbon finding 5): the check runs BEFORE the first lock or
      // read of the stock of the source and before the counter is written, so
      // a scoped person cannot read the stock of another branch through the
      // "Insufficient stock" answer and no number is consumed by a refusal.
      requireBranchAccess(scopeOf(session), transferEnds.fromBranchId)

      // T029 (docs/pospay/LOCK_ORDER.md). The document number of the transfer
      // (slot 10) comes before the items (11a) and the stock rows (11c), and
      // the check of the stock runs under those locks. A refusal is thrown, so
      // the transaction rolls the number and every row back: a refused
      // transfer consumes no number and commits nothing. (It used to be
      // returned from inside the transaction, which committed the number.)
      const transferNo = await nextYearlyCounterNumber(db, tenantId, 'ST', new Date())

      // 11a: the items of the lines, in ascending order of their id.
      const itemIds = sortedUniqueIds(transferItems.map((item) => item.itemId))
      const lockedItems = await db.select({ id: items.id, name: items.name }).from(items)
        .where(and(
          eq(items.tenantId, tenantId),
          inArray(items.id, itemIds)
        ))
        .orderBy(items.id)
        .for('update')
      const lockedNames = new Map(lockedItems.map((item) => [item.id.toLowerCase(), item.name]))

      // 11c: the stock rows of the source location, in ascending order of
      // item and stock location.
      const lockedStock = await db.select({ itemId: warehouseStock.itemId, currentStock: warehouseStock.currentStock }).from(warehouseStock)
        .where(and(
          eq(warehouseStock.tenantId, tenantId),
          eq(warehouseStock.warehouseId, fromWarehouseId),
          inArray(warehouseStock.itemId, itemIds)
        ))
        .orderBy(warehouseStock.itemId, warehouseStock.warehouseId)
        .for('update')
      const stockByItemId = new Map(lockedStock.map((row) => [row.itemId.toLowerCase(), row]))

      // The demand of an item is the demand of all its lines together, so two
      // lines of one item are checked against the stock once, as a whole, in
      // exact thousandths. The first short item of the request is named, with
      // the quantities of all its lines.
      const demandByItemId = new Map<string, bigint>()
      for (const item of transferItems) {
        const key = item.itemId.toLowerCase()
        demandByItemId.set(key, (demandByItemId.get(key) ?? BigInt(0)) + requestedMills(item.quantity))
      }
      const checkedItems = new Set<string>()
      for (const item of transferItems) {
        const key = item.itemId.toLowerCase()
        if (checkedItems.has(key)) continue
        checkedItems.add(key)

        const requestedMillsOfItem = demandByItemId.get(key) ?? BigInt(0)
        const stockRow = stockByItemId.get(key)
        const availableMills = stockRow
          ? parseBaseQuantityText(stockRow.currentStock, { allowNegative: true }).mills
          : BigInt(0)

        if (availableMills < requestedMillsOfItem) {
          const itemName = itemNames.get(item.itemId) ?? lockedNames.get(key) ?? ''
          const available = Number(availableMills) / 1000
          const requested = Number(requestedMillsOfItem) / 1000
          throw new AbortWrite(errorResponse(
            request,
            {
              error: `Insufficient stock for ${itemName}. Available: ${available}, Requested: ${requested}`,
            },
            {
              status: 400,
              issue: {
                code: 'STOCK_TRANSFER_INSUFFICIENT_STOCK',
                params: {
                  itemName,
                  available,
                  requested,
                },
              },
            }
          ))
        }
      }

      // 12: the transfer and its lines.
      const [newTransfer] = await db.insert(stockTransfers).values(stockTransferInsert({
        tenantId,
        transferNo,
        fromWarehouseId,
        toWarehouseId,
        // Station 1.8: both ends of the transfer carry their own branch.
        fromBranchId: transferEnds.fromBranchId,
        toBranchId: transferEnds.toBranchId,
        status: 'draft',
        notes,
        requestedBy: userId,
      })).returning()

      // Create transfer items
      for (const item of transferItems) {
        await db.insert(stockTransferItems).values({
          tenantId,
          transferId: newTransfer.id,
          itemId: item.itemId,
          quantity: item.quantity.toString(),
          notes: item.notes,
        })
      }

      // Fetch the complete transfer with items
      const completeTransfer = await db.query.stockTransfers.findFirst({
        where: and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.id, newTransfer.id)),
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

      // Broadcast the change
      logAndBroadcast(tenantId, 'stock-transfer', 'created', newTransfer.id, { branchIds: [transferEnds.fromBranchId, transferEnds.toBranchId].filter(Boolean) })
      logAndBroadcast(tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [transferEnds.fromBranchId, transferEnds.toBranchId].filter(Boolean) })

      return NextResponse.json(completeTransfer)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    // A refusal of the stock inside the transaction: the transaction is
    // rolled back, and the response it carries is the answer.
    if (error instanceof AbortWrite) return error.response

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return errorResponse(
        request,
        { error: 'User not found for this tenant. Please log out and log in again.' },
        { status: 400, issue: { code: 'TENANT_USER_NOT_FOUND' } }
      )
    }
    logError('api/stock-transfers', error)
    return errorResponse(
      request,
      { error: 'Failed to create stock transfer' },
      { status: 500, issue: { code: 'STOCK_TRANSFER_CREATE_FAILED' } }
    )
  }
}
