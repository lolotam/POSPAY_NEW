import { and, eq } from 'drizzle-orm'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authWithCompany } from '@/lib/auth'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { localUser } from '@/lib/attendance/access'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { withTenant } from '@/lib/db'
import { restaurantOrders } from '@/lib/db/schema'
import { deferIfCollecting, flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { MoneyRangeError, MoneyScaleError } from '@/lib/money'
import { logError } from '@/lib/ai/error-logger'
import { removeServiceCharge } from '@/lib/pos/restaurant-service-removal'
import { allowedOrderTypesFor, ORDER_TYPE_NOT_ALLOWED } from '@/lib/pos/restaurant-order-type-policy'
import type { TenantDb } from '@/lib/db/tenant-context'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { parseOnlineServiceRemovalInput } from '@/lib/validation/schemas/service-charge'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

const OPERATION = 'restaurant.service_charge.remove'

async function freshRemovalTypes(db: TenantDb, actor: { id: string; accountId: string | null }) {
  const identity = { userId: actor.id, accountId: actor.accountId }
  const removal = await requireFreshPermission(db, { ...identity, permission: 'removeServiceCharge' })
  if (removal.kind !== 'granted') return null
  const ordering = await requireFreshPermission(db, { ...identity, permission: 'takeRestaurantOrders' })
  return allowedOrderTypesFor(removal.role, ordering.kind === 'granted' &&
    ordering.role === removal.role && ordering.customRoleId === removal.customRoleId)
}

function removalForbidden() {
  return NextResponse.json(
    { error: 'Forbidden', code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' },
    { status: 403 },
  )
}

// POST remove the automatic service charge of one bill with a mandatory reason.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await authWithCompany()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const resource = validateParams(await params, idParamSchema)
  if (!resource.success) return resource.response
  const { id } = resource.data
  const { tenantId, accountId } = session.user

  try {
    const key = parseIdempotencyKey(request)
    if ('error' in key) return key.error
    if (!key.key) return NextResponse.json({ error: 'Idempotency-Key required' }, { status: 400 })
    const idempotencyKey = key.key

    const { value, effects } = await withDeferredEffects(() => withTenant(session, async (db) => {
      // Current actor, membership and effective permission, read fresh inside
      // the transaction; the client never establishes removal authority.
      const actor = await localUser(db, tenantId, session.user.id, accountId)
      const membership = await resolveMembership(db, accountId, tenantId)
      if (!actor || (accountId && !membership?.isActive)) return removalForbidden()
      const types = await freshRemovalTypes(db, actor)
      if (!types) return removalForbidden()

      const parsedBody = await validateBody(request, z.unknown())
      if (!parsedBody.success) return parsedBody.response
      const input = parseOnlineServiceRemovalInput(parsedBody.data)
      if (!input.ok) {
        return NextResponse.json(
          { error: input.error, ...(input.code && { code: input.code }) },
          { status: input.status },
        )
      }

      const scope = scopeOf(session)
      const [target] = await db.select({ branchId: restaurantOrders.branchId }).from(restaurantOrders)
        .where(and(
          eq(restaurantOrders.tenantId, tenantId),
          eq(restaurantOrders.id, id),
          branchFilter(scope, restaurantOrders.branchId),
        ))
      if (!target) return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
      requireBranchAccess(scope, target.branchId)

      let branchId: string | null = null
      return runIdempotentWrite(db, {
        tenantId,
        scope: OPERATION,
        key: idempotencyKey,
        userId: actor.id,
        membershipId: membership?.id ?? null,
        membershipActive: membership?.isActive ?? !accountId,
        routeResources: { id },
        requestHash: hashRequest(OPERATION, { id }, input.value),
      }, async () => {
        const removed = await removeServiceCharge(db, {
          tenantId,
          actorId: actor.id,
          orderId: id,
          scope,
          expectedUpdatedAt: input.value.expectedUpdatedAt,
          reason: input.value.reason,
          mode: 'online',
          assertOrderAccess: (orderType) => {
            if (!types.some(type => type === orderType)) {
              throw new AbortWrite(NextResponse.json(
                { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED },
                { status: 403 },
              ))
            }
          },
        })
        branchId = removed.branchId
        requireBranchAccess(scope, branchId)
        deferIfCollecting(() => logAndBroadcast(tenantId, 'restaurant-order', 'updated', id, {
          branchIds: [removed.branchId],
        }))
        return NextResponse.json(removed.result)
      }, {
        scope,
        operationBranch: () => branchId,
        authorizeReplay: async (stored) => {
          if (!stored.branchId || (scope.mode !== 'company' && !scope.branchIds.includes(stored.branchId))) {
            return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
          }
          // A stored success is revealed only after current authorization for
          // the person asking now: a revoked actor never receives it.
          const replayActor = await localUser(db, tenantId, session.user.id, accountId)
          const replayMembership = await resolveMembership(db, accountId, tenantId)
          if (!replayActor || (accountId && !replayMembership?.isActive)) return removalForbidden()
          const replayTypes = await freshRemovalTypes(db, replayActor)
          if (!replayTypes) return removalForbidden()
          const [storedOrder] = await db.select({ orderType: restaurantOrders.orderType }).from(restaurantOrders)
            .where(and(
              eq(restaurantOrders.tenantId, tenantId),
              eq(restaurantOrders.id, id),
              eq(restaurantOrders.branchId, stored.branchId),
            ))
          if (!storedOrder) return NextResponse.json({ error: 'Restaurant order not found' }, { status: 404 })
          if (!replayTypes.some(type => type === storedOrder.orderType)) {
            return NextResponse.json(
              { error: 'Order type not allowed', code: ORDER_TYPE_NOT_ALLOWED },
              { status: 403 },
            )
          }
          return null
        },
      })
    }))

    flushEffects(effects)
    return value
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    if (error instanceof MoneyRangeError || error instanceof MoneyScaleError) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }
    logError('api/restaurant-orders/[id]/service-charge/remove', error)
    return NextResponse.json({ error: 'Failed to remove service charge' }, { status: 500 })
  }
}
