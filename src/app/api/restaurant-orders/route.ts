import {direct,isPrepared} from '@/lib/pos/offline/replay'
import {tableConflict, unavailable} from '@/lib/pos/restaurant-table-conflict'
import { projectOrders } from '@/lib/pos/restaurant-kitchen'
import { acceptedLine, amount, billCommand, priceBill, refuse } from '@/lib/pos/restaurant-bill'
import { resolveSalePosProfileRules } from '@/lib/pos/profile-rules'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { users, sales, restaurantBillParts, restaurantOrders, restaurantOrderItems, restaurantTables, customers, posOpeningEntries, tenants } from '@/lib/db/schema'
import { isNull, isNotNull, notExists, inArray, ne, eq, and, desc, sql, or, ilike, gte, lte } from 'drizzle-orm'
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
import { branchFilter, requireBranchAccess, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { OPEN_ORDER_STALE_MS, OPEN_REGISTER_ORDER_TYPES } from '@/lib/pos/restaurant-open-orders'
import { ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import { canRoleHandleOrderType, canTakeOrderType } from '@/lib/pos/restaurant-order-type-access'
import { captureServicePolicy, operationalServicePolicy } from '@/lib/pos/restaurant-service-charge'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'
import { deriveOrderStationProgress } from '@/lib/pos/kitchen-station-progress'
import { deliveryTermsProjection, omitInternalDeliveryEvidence } from '@/lib/pos/delivery/acceptance'

// GET all restaurant orders for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, restaurantOrdersListSchema)
    if (!parsed.success) return parsed.response
    const { openRegisterBranchId, staleOnly, page, pageSize, dispatch } = parsed.data
    if (dispatch) {
      // Explicit dispatch board: only the station of the restaurant reads it,
      // and only when the effective role may handle a delivery (independent of
      // takeRestaurantOrders). Incompatible query modes are refused before the
      // alternative branches of this GET can answer.
      const denied = requirePermission(session, 'manageRestaurantOrders')
      if (denied) return denied
      if (!canRoleHandleOrderType(session, 'delivery')) {
        return NextResponse.json({ error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED }, { status: 403 })
      }
      const { status, tableId, orderType, createdBy, deliveryStatus, startDate, endDate, search, all, running } = parsed.data
      if (openRegisterBranchId || staleOnly || running || tableId || all ||
          (orderType && orderType !== 'delivery')) {
        return NextResponse.json({ error: 'Incompatible query parameters' }, { status: 400 })
      }
      return await withTenant(session, async (db) => {
        const tenantId = session.user.tenantId
        // The tenant and the branch scope of the actor are explicit filters on
        // both the count and the rows (WSR-012, station 1.9b).
        const conditions = []
        conditions.push(eq(restaurantOrders.tenantId, tenantId))
        conditions.push(eq(restaurantOrders.orderType, 'delivery'))
        // Draft and unclassified deliveries are never dispatchable work. Manual,
        // accepted and historical (including legacy NULL state) rows remain.
        const eligibleState = or(
          inArray(restaurantOrders.deliveryPolicyState, ['accepted', 'manual', 'historical']),
          isNull(restaurantOrders.deliveryPolicyState),
        )
        if (eligibleState) conditions.push(eligibleState)
        const scoped = branchFilter(scopeOf(session), restaurantOrders.branchId)
        if (scoped) conditions.push(scoped)
        if (status && status !== 'all') {
          conditions.push(eq(restaurantOrders.status, status))
        }
        if (deliveryStatus) {
          conditions.push(eq(restaurantOrders.deliveryStatus, deliveryStatus))
        }
        if (createdBy) {
          conditions.push(eq(restaurantOrders.createdBy, createdBy))
        }
        if (startDate) {
          conditions.push(gte(restaurantOrders.createdAt, new Date(startDate)))
        }
        if (endDate) {
          const end = new Date(endDate)
          end.setDate(end.getDate() + 1)
          conditions.push(lte(restaurantOrders.createdAt, end))
        }
        if (search) {
          const escaped = escapeLikePattern(search)
          conditions.push(ilike(restaurantOrders.orderNo, `%${escaped}%`))
        }
        const whereClause = and(...conditions)

        const [{ count: totalCount }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(restaurantOrders)
          .where(whereClause)

        const rows = await db.query.restaurantOrders.findMany({
          where: whereClause,
          orderBy: [desc(restaurantOrders.createdAt), desc(restaurantOrders.id)],
          limit: pageSize,
          offset: (page - 1) * pageSize,
        })
        const customerIds = [...new Set(rows.flatMap(order => order.customerId ? [order.customerId] : []))]
        const customerRows = customerIds.length
          ? await db.select({ id: customers.id, name: customers.name, phone: customers.phone })
            .from(customers)
            .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, customerIds)))
          : []
        const customersById = new Map(customerRows.map(customer => [customer.id, customer]))
        const currency = await getTenantCurrency(db, tenantId)
        // Safe projection only: accepted terms come from deliveryTermsProjection;
        // raw decision evidence, draft confirmation and private reasons never leave.
        const data = rows.map(order => ({
          id: order.id,
          branchId: order.branchId,
          orderNo: order.orderNo,
          orderType: order.orderType,
          status: order.status,
          customer: order.customerId ? customersById.get(order.customerId) ?? null : null,
          subtotal: order.subtotal,
          discountAmount: order.discountAmount,
          taxAmount: order.taxAmount,
          tipAmount: order.tipAmount,
          total: order.total,
          deliveryAddress: order.deliveryAddress,
          deliveryPhone: order.deliveryPhone,
          deliveryNotes: order.deliveryNotes,
          driverName: order.driverName,
          driverPhone: order.driverPhone,
          estimatedDeliveryTime: order.estimatedDeliveryTime,
          actualDeliveryTime: order.actualDeliveryTime,
          deliveryStatus: order.deliveryStatus,
          deliveryFee: order.deliveryFee,
          deliveryTerms: deliveryTermsProjection(order, currency),
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
        }))
        return NextResponse.json({
          data,
          pagination: {
            page,
            pageSize,
            total: totalCount,
            totalPages: Math.ceil(totalCount / pageSize),
          },
        })
      })
    }
    if (openRegisterBranchId) {
      const denied = requirePermission(session, 'createSales')
      if (denied) return denied
      return await withTenant(session, async db => {
        requireBranchAccess(scopeOf(session), openRegisterBranchId)
        const cutoff = new Date(Date.now() - OPEN_ORDER_STALE_MS)
        const stale = sql<boolean>`${restaurantOrders.updatedAt} <= ${cutoff.toISOString()}::timestamp`
        const pendingSplit = db.select({ id: restaurantBillParts.id }).from(restaurantBillParts).where(and(
          eq(restaurantBillParts.tenantId, session.user.tenantId),
          eq(restaurantBillParts.branchId, openRegisterBranchId),
          eq(restaurantBillParts.orderId, restaurantOrders.id),
          isNotNull(restaurantBillParts.pendingAttemptKey),
        ))
        const rows = await db.select({
          order: restaurantOrders,
          stale,
          blocked: sql<boolean>`${restaurantOrders.pendingOfflineActionId} is not null
            or ${restaurantOrders.saleId} is not null or exists (${pendingSplit})`,
        }).from(restaurantOrders).where(and(
          eq(restaurantOrders.tenantId, session.user.tenantId),
          eq(restaurantOrders.branchId, openRegisterBranchId),
          eq(restaurantOrders.status, 'open'),
          isNull(restaurantOrders.tableId),
          inArray(restaurantOrders.orderType, OPEN_REGISTER_ORDER_TYPES),
          staleOnly ? stale : undefined,
        )).orderBy(desc(restaurantOrders.createdAt), desc(restaurantOrders.id))
          .limit(pageSize + 1).offset((page - 1) * pageSize)
        const pageRows = rows.slice(0, pageSize)
        const projected = pageRows.length
          ? await projectOrders(db, session.user.tenantId, pageRows.map(row => row.order))
          : []
        const projectedById = new Map(projected.map(row => [row.id, row]))
        return NextResponse.json({
          data: pageRows.map(row => ({
            id: row.order.id,
            orderNo: row.order.orderNo,
            orderType: row.order.orderType,
            updatedAt: row.order.updatedAt,
            stale: row.stale,
            blocked: row.blocked,
            stationProgress: projectedById.has(row.order.id)
              ? deriveOrderStationProgress(projectedById.get(row.order.id)!)
              : undefined,
          })),
          hasNext: rows.length > pageSize,
        })
      })
    }
    const {running}=parsed.data
    if(running){
      const denied=requirePermission(session,'takeRestaurantOrders')
      if(denied)return denied
    }
    const { status, tableId, orderType, createdBy, deliveryStatus, startDate, endDate, search, all } = parsed.data

    return await withTenant(session, async (db) => {
      // Build where conditions (the tenant is filtered explicitly, WSR-012)
      const conditions = []
      conditions.push(eq(restaurantOrders.tenantId, session.user.tenantId))

      // Station 1.9b: the orders of the branches outside the scope of the
      // person are not visible. The filter goes into the conditions, so the
      // count and the rows carry the same filter (B10).
      const scoped = branchFilter(scopeOf(session), restaurantOrders.branchId)
      if (scoped) conditions.push(scoped)

      if(running){
        conditions.push(inArray(restaurantOrders.status,['open','closed']))
        conditions.push(inArray(restaurantOrders.id,db.select({id:restaurantOrderItems.orderId}).from(restaurantOrderItems)
          .where(and(eq(restaurantOrderItems.tenantId,session.user.tenantId),sql`${restaurantOrderItems.quantity} > 0`))))
      }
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

      const orders = await db.query.restaurantOrders.findMany({
        where: whereClause,
        with: {
          table: true,
          customer: true,
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },

        },
        orderBy: [desc(restaurantOrders.createdAt),desc(restaurantOrders.id)],
        limit,
        offset,
      })

      const tenantId=session.user.tenantId
      const [servicePolicyRow] = await db.select({
        enabled: tenants.serviceChargeEnabled,
        rateBps: tenants.serviceChargeRateBps,
        revision: tenants.serviceChargeRevision,
      }).from(tenants).where(eq(tenants.id, tenantId))
      const projected=await projectOrders(db,tenantId,orders)
      const invoices=orders.length?await db.select({id:sales.id,orderId:sales.restaurantOrderId,branchId:sales.branchId})
        .from(sales).where(and(eq(sales.tenantId,tenantId),ne(sales.status,'void'),eq(sales.isReturn,false),
          or(inArray(sales.restaurantOrderId,orders.map(o=>o.id)),inArray(sales.id,orders.flatMap(o=>o.saleId?[o.saleId]:[]))))):[]
      const servers=await db.select({id:users.id,name:users.fullName}).from(users)
        .where(and(eq(users.tenantId,tenantId),inArray(users.id,orders.flatMap(o=>o.serverId?[o.serverId]:[]))))
      const splitIds=orders.flatMap(order=>order.splitMode?[order.id]:[])
      const partInvoice=db.select({id:sales.id}).from(sales).where(and(
        eq(sales.tenantId,restaurantBillParts.tenantId),eq(sales.branchId,restaurantBillParts.branchId),
        eq(sales.restaurantOrderId,restaurantBillParts.orderId),eq(sales.restaurantBillPartId,restaurantBillParts.id),
        eq(sales.isReturn,false),
      ))
      const parts=splitIds.length&&!requirePermission(session,'createSales')?await db.select({
        orderId:restaurantBillParts.orderId,branchId:restaurantBillParts.branchId,
        protected:sql<boolean>`${restaurantBillParts.pendingAttemptKey} is not null`,
        unsettled:sql<boolean>`${notExists(partInvoice)}`,
      }).from(restaurantBillParts).where(and(eq(restaurantBillParts.tenantId,tenantId),
        inArray(restaurantBillParts.branchId,orders.map(o=>o.branchId)),
        inArray(restaurantBillParts.orderId,splitIds))):[]
      const result=projected.map(order=>{
        const current=parts.filter(p=>p.orderId===order.id&&p.branchId===order.branchId)
        const splitSummary=current.length?{protected:current.some(p=>p.protected),partCount:current.length,
          unsettledPartCount:current.filter(p=>p.unsettled).length}:undefined
        const invoice=invoices.find(row=>row.branchId===order.branchId && (row.orderId===order.id ||
          (!row.orderId && row.id===order.saleId)) && (!order.saleId||order.saleId===row.id))
        return {...order,splitSummary,serverName:servers.find(u=>u.id===order.serverId)?.name??null,paid:!order.splitMode && !!invoice,saleId:order.splitMode?null:invoice?.id??null,stationProgress:deriveOrderStationProgress(order)}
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
        },
        // Station 5.2: read-only operational policy for authorized order takers.
        servicePolicy: operationalServicePolicy({
          enabled: servicePolicyRow?.enabled ?? false,
          rateBps: servicePolicyRow?.rateBps ?? null,
          revision: servicePolicyRow?.revision ?? 0,
        }),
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

    const permError = requirePermission(session, 'takeRestaurantOrders')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const userId = await resolveUserIdRequired(session)

    if(await isPrepared(request))return direct(request,'order.create')
    const parsed = await validateBody(request, createRestaurantOrderSchema)
    if (!parsed.success) return parsed.response
    const { tableId, customerId, orderType, customerCount,
      deliveryAddress, deliveryPhone, deliveryNotes, deliveryFee,
      posOpeningEntryId } = parsed.data

    // The order type the role of the person may not take: the waiter takes
    // the orders of the tables and of the cars, never a takeaway or a
    // delivery.
    if (!canTakeOrderType(session, orderType)) {
      return NextResponse.json({ error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED }, { status: 403 })
    }

    return await billCommand(request, session, userId, 'restaurant.create', {}, parsed.data, async (db, scope) => {
      const tenantId = session.user.tenantId
      // The currency of the tenant decides the number of decimals of the delivery fee.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the delivery fee is checked against it.
      let deliveryFeeText = '0'
      if (deliveryFee !== undefined) {
        const parsed = parseMoneyInput(toAmountText(deliveryFee), currency)
        if (!parsed.ok) {
          refuse('Invalid delivery fee')
        }
        deliveryFeeText = parsed.value
      }

      // Validate customer if provided
      if (customerId) {
        const customer = await db.query.customers.findFirst({
          where: and(
            eq(customers.id, customerId),
            eq(customers.tenantId, session.user.tenantId),
            isNull(customers.archivedAt),
          ),
        })
        if (!customer) {
          refuse('Customer not found', 404)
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
        if (posOpeningEntryId) {
          const [opening] = await tx.select({ id: posOpeningEntries.id }).from(posOpeningEntries)
            .where(and(eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.id, posOpeningEntryId)))
          if (!opening) refuse('Opening not found', 404)
        }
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

        // Station 5.2: the accepted policy is frozen when the order is first saved.
        const [policyRow] = await tx.select({
          enabled: tenants.serviceChargeEnabled,
          rateBps: tenants.serviceChargeRateBps,
          revision: tenants.serviceChargeRevision,
        }).from(tenants).where(eq(tenants.id, tenantId))
        const serviceSnapshot = captureServicePolicy({
          enabled: policyRow?.enabled ?? false,
          rateBps: policyRow?.rateBps ?? null,
          revision: policyRow?.revision ?? 0,
          currency,
        })

        // Station 1.9, K6: the order lands in this branch, so the branch has
        // to be inside the scope of the person. Station 1.9b, B15: the check
        // runs before the counter is written, so a refused request consumes no number.
        requireBranchAccess(scopeOf(session), orderBranchId)

        // Station 5.10 (slot 2b): the classification of a new delivery order
        // follows the locked policy of its branch. The policy row is acquired
        // FOR SHARE (or the parent branch row while no policy row exists)
        // before the order row is written. An active policy starts the order
        // as a draft with no fee; an explicit client fee is refused. An
        // inactive or absent policy records the explicit manual charge.
        let governedDelivery = false
        if (orderType === 'delivery') {
          const policyLock = await lockDeliveryPolicy(tenantDb, tenantId, orderBranchId, 'share')
          if (!policyLock.branchFound) refuse('Branch not found', 404)
          governedDelivery = policyLock.policy?.isActive === true
          if (governedDelivery && deliveryFee !== undefined) {
            refuse('Delivery fee mismatch', 409, 'DELIVERY_FEE_MISMATCH')
          }
        }

        // B8: a new table bill enters the set of the open bills of the branch,
        // the set the close of a shift reads. The branch lock is taken here,
        // after the lock of the shift the resolver may have taken and before
        // the order is written, so a close that is reading the set cannot
        // miss this bill. A takeaway or a delivery order is not a table bill,
        // so it never enters that set.
        if (orderType === 'dine_in') {
          await lockBranchTableBills(tx, session.user.tenantId, orderBranchId)
        }

        let assignedServer = parsed.data.serverId
        // Validate table exists and is available (for dine_in)
        if (tableId) {
          requireCompanyScreen(scope)
          const [table] = await tx.select().from(restaurantTables).where(and(eq(restaurantTables.id, tableId),
            eq(restaurantTables.tenantId, tenantId))).for('update')
          assignedServer ??= table?.serverId
          if (!table?.isActive || table.currentOrderId) unavailable()
          if (orderType === 'dine_in' && table.status !== 'available' && table.status !== 'reserved') {
            unavailable()
          }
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
          orderType: orderType as 'dine_in' | 'takeaway' | 'delivery' | 'drive_through',
          status: 'open',
          customerCount: customerCount || 1,
          subtotal: toDbAmount('0', currency, { integerDigits: 11 }),
          taxAmount: toDbAmount('0', currency, { integerDigits: 11 }),
          tipAmount: amount(parsed.data.tipAmount ?? '0', currency),
          discountType: parsed.data.discountType,
          discountValue: parsed.data.discountValue,
          discountReason: parsed.data.discountReason,
          serverId: assignedServer,
          total: toDbAmount('0', currency, { integerDigits: 11 }),
          ...(serviceSnapshot ?? {}),
          // Delivery fields (station 5.10): the explicit state classifies the
          // row. A governed delivery is a draft waiting for confirmation and
          // carries no fee yet; an inactive policy records the manual charge
          // with no governed evidence.
          ...(orderType === 'delivery' && {
            deliveryAddress: deliveryAddress || null,
            deliveryPhone: deliveryPhone || null,
            deliveryNotes: deliveryNotes || null,
            deliveryStatus: 'pending' as const,
            deliveryPolicyState: governedDelivery ? ('draft' as const) : ('manual' as const),
            deliveryAcceptedAt: governedDelivery ? null : new Date(),
            deliveryDecisionRevision: governedDelivery ? 0 : 1,
            deliveryFee: governedDelivery
              ? null
              : toDbAmount(deliveryFeeText, currency, { integerDigits: 11 }),
          }),
          createdBy: userId,
        })).returning()
        const newOrder = (orderResult as typeof restaurantOrders.$inferSelect[])[0]

        if (newOrder.serverId && !(await checkStaffAllowedInBranch(tenantDb, tenantId, orderBranchId, [newOrder.serverId])).ok) {
          refuse('Invalid server')
        }
        const profile = await resolveSalePosProfileRules(tenantDb, { tenantId, userId, posOpeningEntryId, branchId: orderBranchId, scope })
        const values = []
        for (const line of parsed.data.items) values.push(await acceptedLine(tenantDb, newOrder, line, profile))
        await tx.insert(restaurantOrderItems).values(values)
        const { header, lines } = await priceBill(tenantDb, newOrder, profile)
        if (parsed.data.total !== undefined && amount(parsed.data.total, currency) !== header.total) refuse('Incorrect total')
        const [saved] = await tx.update(restaurantOrders).set(header)
          .where(and(eq(restaurantOrders.tenantId, tenantId), eq(restaurantOrders.id, newOrder.id))).returning()
        if (tableId) {
          await tx.update(restaurantTables).set({ status: 'occupied', currentOrderId: saved.id, occupiedAt: new Date() })
            .where(and(eq(restaurantTables.tenantId, tenantId), eq(restaurantTables.id, tableId)))
          logAndBroadcast(tenantId, 'table', 'updated', tableId)
        }
        return { ...omitInternalDeliveryEvidence(saved), hasSent: false, kitchenOrders: [], unsentQuantity: lines.reduce((n,line) => n + line.quantity, 0), items: lines.map(line => ({ ...line, sentQuantity: 0, unsentQuantity: line.quantity, voidedQuantity: 0 })), deliveryTerms: deliveryTermsProjection(saved, currency) }
      })
      logAndBroadcast(tenantId, 'restaurant-order', 'created', result.id, { branchIds: [result.branchId] })
      return { branchId: result.branchId, result }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403 (the shift of
    // another cashier).
    const conflict = tableConflict(error)
    if (conflict) return conflict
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
