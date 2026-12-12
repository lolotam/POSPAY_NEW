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
      // Verify warehouses exist and belong to tenant (RLS scopes the query)
      const fromWarehouse = await db.query.warehouses.findFirst({
        where: and(
          eq(warehouses.id, fromWarehouseId),
          eq(warehouses.isActive, true)
        ),
      })

      const toWarehouse = await db.query.warehouses.findFirst({
        where: and(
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
          session.user.tenantId,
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

      // Validate the items themselves (RLS scopes all queries). The service
      // check of Salon 4.2 stays first: a service is refused with 400 whatever
      // the branch of the person is.
      const itemNames = new Map<string, string>()
      for (const item of transferItems) {
        // Check item exists
        const itemExists = await db.query.items.findFirst({
          where: eq(items.id, item.itemId),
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

      // Check stock availability in source warehouse (FOR UPDATE to prevent over-commit)
      for (const item of transferItems) {
        const [stock] = await db
          .select()
          .from(warehouseStock)
          .where(and(
            eq(warehouseStock.warehouseId, fromWarehouseId),
            eq(warehouseStock.itemId, item.itemId)
          ))
          .for('update')

        const available = parseFloat(stock?.currentStock || '0')

        if (available < item.quantity) {
          return errorResponse(
            request,
            {
              error: `Insufficient stock for ${itemNames.get(item.itemId)}. Available: ${available}, Requested: ${item.quantity}`,
            },
            {
              status: 400,
              issue: {
                code: 'STOCK_TRANSFER_INSUFFICIENT_STOCK',
                params: {
                  itemName: itemNames.get(item.itemId) ?? '',
                  available,
                  requested: item.quantity,
                },
              },
            }
          )
        }
      }

      // Generate transfer number from per-tenant yearly counter (safe under branch RLS, B26)
      const transferNo = await nextYearlyCounterNumber(db, session.user.tenantId, 'ST', new Date())

      // Create the transfer
      const [newTransfer] = await db.insert(stockTransfers).values(stockTransferInsert({
        tenantId: session.user.tenantId,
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
          tenantId: session.user.tenantId,
          transferId: newTransfer.id,
          itemId: item.itemId,
          quantity: item.quantity.toString(),
          notes: item.notes,
        })
      }

      // Fetch the complete transfer with items
      const completeTransfer = await db.query.stockTransfers.findFirst({
        where: eq(stockTransfers.id, newTransfer.id),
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
      logAndBroadcast(session.user.tenantId, 'stock-transfer', 'created', newTransfer.id, { branchIds: [transferEnds.fromBranchId, transferEnds.toBranchId].filter(Boolean) })
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [transferEnds.fromBranchId, transferEnds.toBranchId].filter(Boolean) })

      return NextResponse.json(completeTransfer)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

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
