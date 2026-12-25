import { NextRequest, NextResponse } from 'next/server'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { logError } from '@/lib/ai/error-logger'
import { jsonBody } from '@/lib/attendance/http'
import { authWithCompany } from '@/lib/auth'
import { BranchScopeError } from '@/lib/branches/errors'
import { loadBranchScope, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { restaurantOrders, users } from '@/lib/db/schema'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import {
  collectionRefusalResponse,
  CustomerDisplayCollectionError,
  recordCashierCollection,
  requireCurrentPickupAuthority,
} from '@/lib/restaurant/customer-display/collection'
import { pickup, validationRefusal } from '@/lib/validation/schemas/customer-display'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

type BroadcastInfo = {
  tenantId: string
  branchId: string
  orderId: string
  kitchenOrderIds: string[]
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ status: 401, error: 'Unauthorized' }, { status: 401 })
    }

    const rawId = (await params).id
    const idParsed = z.uuid().safeParse(rawId)
    if (!idParsed.success) {
      return collectionRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST')
    }
    const id = idParsed.data

    const parsedKey = parseIdempotencyKey(request)
    if ('error' in parsedKey) {
      return collectionRefusalResponse(400, 'CUSTOMER_DISPLAY_INVALID_REQUEST')
    }
    if (!parsedKey.key) {
      return NextResponse.json({ status: 400, error: 'Idempotency-Key required' }, { status: 400 })
    }
    const idempotencyKey = parsedKey.key

    const parsedBody = pickup.safeParse(await jsonBody(request))
    const refusal = validationRefusal(parsedBody)
    if (refusal || !parsedBody.success) {
      const code = refusal?.code === 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED'
        ? 'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED'
        : 'CUSTOMER_DISPLAY_INVALID_REQUEST'
      return collectionRefusalResponse(400, code)
    }
    const body = parsedBody.data

    const broadcasts: BroadcastInfo[] = []

    const response = await withTenant(session, async (db) => {
      const authority = await requireCurrentPickupAuthority(db, session)
      if (!authority.ok) return authority.response

      const tenantId = session.user.tenantId
      const userFilter = session.user.id
        ? eq(users.id, session.user.id)
        : session.user.accountId
          ? eq(users.accountId, session.user.accountId)
          : null
      if (!userFilter) return collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
      const activeUsers = await db.select({ id: users.id }).from(users).where(and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        userFilter,
      )).limit(2)
      if (activeUsers.length !== 1) return collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
      const userId = activeUsers[0].id

      const membership = await resolveMembership(db, session.user.accountId, tenantId)
      if (session.user.accountId && (!membership || !membership.isActive)) {
        return collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
      }

      const [preview] = await db.select({
        branchId: restaurantOrders.branchId,
        orderType: restaurantOrders.orderType,
      }).from(restaurantOrders).where(and(
        eq(restaurantOrders.id, id),
        eq(restaurantOrders.tenantId, tenantId),
      )).limit(1)
      if (!preview) return collectionRefusalResponse(404, 'ROW_NOT_FOUND')

      const scope = scopeOf(session)
      requireBranchAccess(scope, preview.branchId)
      if (!authority.allowedOrderTypes.includes(preview.orderType)) {
        return collectionRefusalResponse(403, 'ORDER_TYPE_NOT_ALLOWED')
      }

      let recordedCollectionId: string | null = null

      const reservation = {
        tenantId,
        scope: 'restaurant.picked-up',
        key: idempotencyKey,
        userId,
        membershipId: membership?.id ?? null,
        membershipActive: membership?.isActive ?? true,
        routeResources: { orderId: id },
        requestHash: hashRequest('restaurant.picked-up', { orderId: id }, body),
      }

      const written = await runIdempotentWrite(db, reservation, async () => {
        await lockBranchTableBills(db, tenantId, preview.branchId)

        const [lockedOrder] = await db.select({
          branchId: restaurantOrders.branchId,
          orderType: restaurantOrders.orderType,
        }).from(restaurantOrders).where(and(
          eq(restaurantOrders.id, id),
          eq(restaurantOrders.tenantId, tenantId),
        )).for('update')
        if (!lockedOrder) throw new CustomerDisplayCollectionError(404, 'ROW_NOT_FOUND')
        if (lockedOrder.branchId !== preview.branchId || lockedOrder.orderType !== preview.orderType) {
          throw new CustomerDisplayCollectionError(409, 'CONFLICT')
        }

        const outcome = await recordCashierCollection(db, {
          tenantId,
          branchId: preview.branchId,
          orderId: id,
          actorUserId: userId,
          expectedPreparationRevision: body.expectedPreparationRevision,
          paymentChecked: body.paymentChecked,
        })
        recordedCollectionId = outcome.collectionId
        broadcasts.push({
          tenantId,
          branchId: preview.branchId,
          orderId: id,
          kitchenOrderIds: outcome.kitchenOrderIds,
        })
        return NextResponse.json(outcome.result, {
          status: 200,
          headers: { 'Cache-Control': 'private, no-store' },
        })
      }, {
        scope,
        operationBranch: () => preview.branchId,
        resourceIdFromBody: () => recordedCollectionId,
        authorizeReplay: async (key) => {
          const replayAuth = await requireCurrentPickupAuthority(db, session)
          if (!replayAuth.ok) return replayAuth.response
          const replayMembership = await resolveMembership(db, session.user.accountId, tenantId)
          if (session.user.accountId && (!replayMembership || !replayMembership.isActive)) {
            return collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
          }
          const freshScope = await loadBranchScope(db, tenantId, userId)
          if (!key.branchId) return collectionRefusalResponse(409, 'CONFLICT')
          requireBranchAccess(freshScope, key.branchId)
          const [current] = await db.select({
            branchId: restaurantOrders.branchId,
            orderType: restaurantOrders.orderType,
          }).from(restaurantOrders).where(and(
            eq(restaurantOrders.id, id),
            eq(restaurantOrders.tenantId, tenantId),
          )).limit(1)
          if (!current) return collectionRefusalResponse(404, 'ROW_NOT_FOUND')
          if (current.branchId !== key.branchId) {
            return collectionRefusalResponse(403, 'BRANCH_OUT_OF_SCOPE')
          }
          if (!replayAuth.allowedOrderTypes.includes(current.orderType)) {
            return collectionRefusalResponse(403, 'ORDER_TYPE_NOT_ALLOWED')
          }
          return null
        },
      })

      if (written.status === 422) {
        return NextResponse.json(
          { status: 422, error: 'Idempotency-Key reused with a different request' },
          { status: 422, headers: { 'Cache-Control': 'private, no-store' } },
        )
      }
      if (written.status === 503) {
        const writtenBody = await written.clone().json().catch(() => null) as { status?: unknown; error?: unknown } | null
        if (writtenBody?.status === 503 && typeof writtenBody.error === 'string') {
          written.headers.set('Cache-Control', 'private, no-store')
          return written
        }
        return NextResponse.json(
          { status: 503, error: 'Request in progress, retry' },
          { status: 503, headers: { 'Cache-Control': 'private, no-store' } },
        )
      }
      if (written.status === 403) {
        const writtenBody = await written.clone().json().catch(() => null) as { code?: unknown } | null
        if (!writtenBody || typeof writtenBody.code !== 'string') {
          const refusal = collectionRefusalResponse(403, 'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN')
          refusal.headers.set('Cache-Control', 'private, no-store')
          return refusal
        }
      }
      written.headers.set('Cache-Control', 'private, no-store')
      return written
    })

    for (const info of broadcasts) {
      logAndBroadcast(info.tenantId, 'restaurant-order', 'updated', info.orderId, {
        branchIds: [info.branchId],
      })
      for (const batchId of info.kitchenOrderIds) {
        logAndBroadcast(
          info.tenantId,
          'kitchen-order',
          'updated',
          batchId,
          { branchIds: [info.branchId] },
          { restaurantOrderId: info.orderId },
        )
      }
    }

    return response
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    if (error instanceof CustomerDisplayCollectionError) {
      return collectionRefusalResponse(error.status, error.code)
    }
    if (error instanceof BranchScopeError) {
      return collectionRefusalResponse(403, 'BRANCH_OUT_OF_SCOPE')
    }
    logError('api/restaurant-orders/[id]/picked-up', new Error('Restaurant order pickup failed'))
    return NextResponse.json({ error: 'Failed to record pickup' }, { status: 500 })
  }
}
