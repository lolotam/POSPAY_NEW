import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { restaurantOrders, kitchenOrders, restaurantTables, customers } from '@/lib/db/schema'
import { eq, and, desc, sql, or, ilike, gte, lte } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { restaurantOrdersListSchema, createRestaurantOrderSchema } from '@/lib/validation/schemas/restaurant'
import { MoneyRangeError, MoneyScaleError, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { branchIdOf, findOpenShiftOfCashier, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import type { TenantDb } from '@/lib/db/tenant-context'
import { restaurantOrderInsert } from '@/lib/branches/inserts'
import { nextCounterNumber } from '@/lib/db/document-number'
import { branchFilter, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'

// GET all restaurant orders for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, restaurantOrdersListSchema)
    if (!parsed.success) return parsed.response
    const { status, tableId, orderType, createdBy, deliveryStatus, startDate, endDate, search, page, pageSize, all } = parsed.data

    return await withTenant(session, async (db) => {
      // Build where conditions (the tenant is filtered explicitly, WSR-012)
      const conditions = []
      conditions.push(eq(restaurantOrders.tenantId, session.user.tenantId))

      // Station 1.9b: the orders of the branches outside the scope of the
      // person are not visible. The filter goes into the conditions, so the
      // count and the rows carry the same filter (B10).
      const scoped = branchFilter(scopeOf(session), restaurantOrders.branchId)
      if (scoped) conditions.push(scoped)

      if (status && status !== 'all') {
        conditions.push(eq(restaurantOrders.status, status))
      }

      if (tableId) {
        conditions.push(eq(restaurantOrders.tableId, tableId))
      }

      if (orderType) {
        conditions.push(eq(restaurantOrders.orderType, orderType))
      }

      if (startDate) {
        conditions.push(gte(restaurantOrders.createdAt, new Date(startDate)))
      }

      if (endDate) {
        // Add 1 day to include the end date
        const end = new Date(endDate)
        end.setDate(end.getDate() + 1)
        conditions.push(lte(restaurantOrders.createdAt, end))
      }

      if (createdBy) {
        conditions.push(eq(restaurantOrders.createdBy, createdBy))
      }

      if (deliveryStatus) {
        conditions.push(eq(restaurantOrders.deliveryStatus, deliveryStatus))
      }

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(restaurantOrders.orderNo, `%${escaped}%`)
          )
        )
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(restaurantOrders)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db.query.restaurantOrders.findMany({
        where: whereClause,
        with: {
          table: true,
          customer: true,
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: true,
          kitchenOrder: {
            with: {
              items: true,
            },
          },
        },
        orderBy: [desc(restaurantOrders.createdAt)],
        limit,
        offset,
      })

      if (all) {
        return NextResponse.json(result)
      }

      return NextResponse.json({
        data: result,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/restaurant-orders', error)
    return NextResponse.json({ error: 'Failed to fetch restaurant orders' }, { status: 500 })
  }
}

// POST create new restaurant order
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageRestaurantOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const userId = await resolveUserIdRequired(session)

    const parsed = await validateBody(request, createRestaurantOrderSchema)
    if (!parsed.success) return parsed.response
    const { tableId, customerId, orderType, customerCount,
      deliveryAddress, deliveryPhone, deliveryNotes, deliveryFee,
      posOpeningEntryId } = parsed.data

    return await withTenant(session, async (db) => {
      // The currency of the tenant decides the number of decimals of the delivery fee.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the delivery fee is checked against it.
      let deliveryFeeText = '0'
      if (deliveryFee !== undefined) {
        const parsed = parseMoneyInput(toAmountText(deliveryFee), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `Delivery fee is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
        deliveryFeeText = parsed.value
      }

      // Validate table exists and is available (for dine_in)
      if (tableId) {
        const table = await db.query.restaurantTables.findFirst({
          where: and(
            eq(restaurantTables.id, tableId),
            eq(restaurantTables.tenantId, session.user.tenantId),
          ),
        })

        if (!table) {
          return NextResponse.json({ error: 'Table not found' }, { status: 404 })
        }

        if (orderType === 'dine_in' && table.status !== 'available' && table.status !== 'reserved') {
          return NextResponse.json({ error: 'Table is not available' }, { status: 400 })
        }
      }

      // Validate customer if provided
      if (customerId) {
        const customer = await db.query.customers.findFirst({
          where: and(
            eq(customers.id, customerId),
            eq(customers.tenantId, session.user.tenantId),
          ),
        })
        if (!customer) {
          return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
        }
      }

      // Create order with atomic order number generation
      const result = await db.transaction(async (tx) => {
        // Station 1.8: the branch of this order.
        //
        // The order is taken in the shift of the actor when the request
        // names one: the resolver checks that the shift is open, that it
        // belongs to this cashier and that its register and its stock
        // location agree on a branch.
        //
        // A request that names no shift does NOT fall back to the default
        // branch right away: the open shift of the actor is looked up first
        // (the shift of the waiter is the shift of the order), and only a
        // cashier without an open shift takes the default branch of the
        // company.
        const tenantDb = tx as unknown as TenantDb
        const actorOpenShift = posOpeningEntryId
          ? null
          : await findOpenShiftOfCashier(tenantDb, session.user.tenantId, userId)
        const orderBranch = posOpeningEntryId
          ? await resolveBranch(tenantDb, session.user.tenantId, {
              kind: 'shift',
              openingEntryId: posOpeningEntryId,
              actorUserId: userId,
            })
          : actorOpenShift
            ? await resolveBranch(tenantDb, session.user.tenantId, {
                kind: 'shift',
                openingEntryId: actorOpenShift.id,
                actorUserId: userId,
              })
            : await resolveBranch(tenantDb, session.user.tenantId, { kind: 'default' })
        const orderBranchId = branchIdOf(orderBranch)

        // Station 1.9, K6: the order lands in this branch, so the branch has
        // to be inside the scope of the person. Station 1.9b, B15: the check
        // runs before the counter is written, so a refused request consumes no number.
        requireBranchAccess(scopeOf(session), orderBranchId)

        // B8: a new table bill enters the set of the open bills of the branch,
        // the set the close of a shift reads. The branch lock is taken here,
        // after the lock of the shift the resolver may have taken and before
        // the order is written, so a close that is reading the set cannot
        // miss this bill. A takeaway or a delivery order is not a table bill,
        // so it never enters that set.
        if (orderType === 'dine_in') {
          await lockBranchTableBills(tx, session.user.tenantId, orderBranchId)
        }

        // Generate order number from per-tenant counter (safe under branch RLS, B26)
        const orderNo = await nextCounterNumber(tx, session.user.tenantId, 'RO')

        // Create the restaurant order
        const orderResult = await tx.insert(restaurantOrders).values(restaurantOrderInsert({
          tenantId: session.user.tenantId,
          orderNo,
          tableId: tableId || null,
          customerId: customerId || null,
          // Station 1.8: the branch of this order.
          branchId: orderBranchId,
          orderType: orderType as 'dine_in' | 'takeaway' | 'delivery',
          status: 'open',
          customerCount: customerCount || 1,
          subtotal: toDbAmount('0', currency, { integerDigits: 11 }),
          taxAmount: toDbAmount('0', currency, { integerDigits: 11 }),
          tipAmount: toDbAmount('0', currency, { integerDigits: 11 }),
          total: toDbAmount('0', currency, { integerDigits: 11 }),
          // Delivery fields
          ...(orderType === 'delivery' && {
            deliveryAddress: deliveryAddress || null,
            deliveryPhone: deliveryPhone || null,
            deliveryNotes: deliveryNotes || null,
            deliveryFee: toDbAmount(deliveryFeeText, currency, { integerDigits: 11 }),
            deliveryStatus: 'pending' as const,
          }),
          createdBy: userId,
        })).returning()
        const newOrder = (orderResult as typeof restaurantOrders.$inferSelect[])[0]

        // Create associated kitchen order
        const kitchenResult = await tx.insert(kitchenOrders).values({
          tenantId: session.user.tenantId,
          restaurantOrderId: newOrder.id,
          status: 'pending',
        }).returning()
        const newKitchenOrder = (kitchenResult as typeof kitchenOrders.$inferSelect[])[0]

        // Set table status to 'occupied' for dine_in orders
        if (orderType === 'dine_in' && tableId) {
          await tx.update(restaurantTables)
            .set({
              status: 'occupied',
            })
            .where(and(
              eq(restaurantTables.id, tableId),
              eq(restaurantTables.tenantId, session.user.tenantId),
            ))

          // Broadcast table update
          logAndBroadcast(session.user.tenantId, 'table', 'updated', tableId)
        }

        return { order: newOrder, kitchenOrder: newKitchenOrder }
      })

      // Broadcast the changes
      logAndBroadcast(session.user.tenantId, 'restaurant-order', 'created', result.order.id, { branchIds: [result.order.branchId] })
      logAndBroadcast(session.user.tenantId, 'kitchen-order', 'created', result.kitchenOrder.id, { branchIds: [result.order.branchId] })

      return NextResponse.json(result.order)
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403 (the shift of
    // another cashier).
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    logError('api/restaurant-orders', error)
    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to create restaurant order' }, { status: 500 })
  }
}
