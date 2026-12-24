/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  seedRestaurantDeliveryFixture,
  type FixtureRole,
} from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'
import { withTenantTransaction } from '@/lib/db/tenant-context'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  readBranchTimeZone,
  readEffectiveBranchTimeZone,
} from '@/lib/branches/read-timezone'
import {
  evaluateBranchDeliveryHours,
  resolveDeliveryDecisionTime,
} from '@/lib/pos/delivery/decision'
import { isScheduledServiceField } from '@/lib/pos/delivery/scheduling'
import {
  createRestaurantOrderSchema,
  updateRestaurantOrderSchema,
} from '@/lib/validation/schemas/restaurant'
import {
  deliveryDraftConfirmationRequestSchema,
  deliveryExceptionRequestSchema,
  onlineDeliveryConfirmationSchema,
} from '@/lib/validation/schemas/restaurant-delivery'
import { createSaleSchema } from '@/lib/validation/schemas/sales'
import { preparedBody } from '@/lib/validation/schemas/offline-pos'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

import { GET as getDeliveryPolicy } from '@/app/api/branches/[id]/delivery-policy/route'
import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>

type RouteSession = Record<string, unknown>

function sessionFor(
  user: FixtureRole,
  tenantId: string,
  tenantSlug: string,
  options: { role?: string; businessType?: string; name?: string } = {},
): RouteSession {
  const role = options.role ?? user.role
  return {
    user: {
      id: user.id,
      role,
      customRoleId: null,
      businessType: options.businessType ?? 'restaurant',
      mode: 'company',
      isOwner: role === 'owner',
      tenantId,
      tenantSlug,
      name: options.name ?? user.name,
      email: user.email,
    },
  }
}

function signIn(session: RouteSession) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
}

async function withDecisionTx<T>(
  tenantId: string,
  callback: (tx: Parameters<typeof resolveDeliveryDecisionTime>[0]) => Promise<T>,
): Promise<T> {
  return withTenantTransaction(systemTenant(tenantId, 'delivery hours test'), callback)
}

async function evaluateBranch(
  tenantId: string,
  branchId: string,
  now: string,
  maxLookaheadDays?: number,
) {
  return withDecisionTx(tenantId, (tx) =>
    evaluateBranchDeliveryHours(tx, tenantId, branchId, { now, maxLookaheadDays }),
  )
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(async () => {
  jest.clearAllMocks()
  await pg.query(
    'update branches set timezone = $1 where tenant_id = any($2::uuid[])',
    ['Asia/Kuwait', [f.a.tenantId, f.b.tenantId]],
  )
  await pg.query(
    'update tenants set timezone = $1 where id = any($2::uuid[])',
    ['Asia/Kuwait', [f.a.tenantId, f.b.tenantId]],
  )
})

describe('US5 authoritative branch hours routes and persistence', () => {
  it('falls back to a valid tenant zone when the branch zone is invalid', async () => {
    await pg.query(
      'update branches set timezone = $1 where tenant_id = $2 and id = $3',
      ['+03:00', f.a.tenantId, f.a1.branchId],
    )
    await pg.query(
      'update tenants set timezone = $1 where id = $2',
      ['Asia/Dubai', f.a.tenantId],
    )

    const branchZone = await withDecisionTx(f.a.tenantId, (tx) =>
      readBranchTimeZone(tx, f.a.tenantId, f.a1.branchId),
    )
    expect(branchZone).toBeNull()

    const effective = await withDecisionTx(f.a.tenantId, (tx) =>
      readEffectiveBranchTimeZone(tx, f.a.tenantId, f.a1.branchId),
    )
    expect(effective).toBe('Asia/Dubai')

    // 18:30 UTC is 22:30 in Dubai (cutoff) and 21:30 in Kuwait (open).
    const cutoff = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T18:30:00.000Z')
    expect(cutoff).toMatchObject({
      governed: true,
      status: 'cutoff',
      refusalCode: 'DELIVERY_PREP_CUTOFF',
      timeZone: 'Asia/Dubai',
      policyRevision: 3,
    })
    const open = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T18:29:59.000Z')
    expect(open).toMatchObject({ status: 'open', timeZone: 'Asia/Dubai', cutoffLocal: '22:30' })

    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const response = await getDeliveryPolicy(
      new NextRequest(`http://localhost/api/branches/${f.a1.branchId}/delivery-policy`),
      { params: Promise.resolve({ id: f.a1.branchId }) },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ timeZone: 'Asia/Dubai', revision: 3 })
  })

  it('prefers the valid branch zone over the tenant zone', async () => {
    await pg.query(
      'update branches set timezone = $1 where tenant_id = $2 and id = $3',
      ['Asia/Kuwait', f.a.tenantId, f.a1.branchId],
    )
    await pg.query(
      'update tenants set timezone = $1 where id = $2',
      ['Asia/Dubai', f.a.tenantId],
    )
    const resolved = await withDecisionTx(f.a.tenantId, (tx) =>
      resolveDeliveryDecisionTime(tx, f.a.tenantId, f.a1.branchId, {
        now: '2026-12-20T19:30:00.000Z',
      }),
    )
    expect(resolved).toMatchObject({
      kind: 'resolved',
      timeZone: 'Asia/Kuwait',
      epochMs: Date.parse('2026-12-20T19:30:00.000Z'),
    })
    const decision = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T19:30:00.000Z')
    expect(decision.status).toBe('cutoff')
    expect(decision.timeZone).toBe('Asia/Kuwait')
  })

  it('refuses governed availability when neither branch nor tenant has a valid zone', async () => {
    await pg.query(
      'update branches set timezone = $1 where tenant_id = $2 and id = $3',
      ['Not/AZone', f.a.tenantId, f.a1.branchId],
    )
    await pg.query(
      'update tenants set timezone = $1 where id = $2',
      ['Nowhere/Invalid', f.a.tenantId],
    )

    const resolved = await withDecisionTx(f.a.tenantId, (tx) =>
      resolveDeliveryDecisionTime(tx, f.a.tenantId, f.a1.branchId, {
        now: '2026-12-20T12:00:00.000Z',
      }),
    )
    expect(resolved).toMatchObject({
      kind: 'unavailable',
      timeZone: null,
      reason: 'invalid_time_zone',
    })

    const decision = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T12:00:00.000Z')
    expect(decision).toMatchObject({
      governed: true,
      policyMode: 'governed',
      status: 'unavailable',
      refusalCode: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      acceptsOrdinaryDelivery: false,
      timeZone: null,
      reason: 'invalid_time_zone',
      policyRevision: 3,
    })

    signIn(sessionFor(f.managerA, f.a.tenantId, f.a.slug))
    const response = await getDeliveryPolicy(
      new NextRequest(`http://localhost/api/branches/${f.a1.branchId}/delivery-policy`),
      { params: Promise.resolve({ id: f.a1.branchId }) },
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ timeZone: null })
  })

  it('uses the server-controlled instant, not an inaccurate register clock', async () => {
    // The fixture branch hours are 10:00-23:00 Asia/Kuwait (UTC+3).
    // 07:00 UTC is 10:00 local; 19:30 UTC is 22:30 local.
    const open = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T07:00:00.000Z')
    expect(open).toMatchObject({
      status: 'open',
      localDate: '2026-12-20',
      localTime: '10:00:00',
      evaluatedAt: '2026-12-20T07:00:00.000Z',
    })

    const cutoff = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T19:30:00.000Z')
    expect(cutoff).toMatchObject({
      status: 'cutoff',
      refusalCode: 'DELIVERY_PREP_CUTOFF',
      localDate: '2026-12-20',
      localTime: '22:30:00',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      evaluatedAt: '2026-12-20T19:30:00.000Z',
    })

    const closed = await evaluateBranch(f.a.tenantId, f.a1.branchId, '2026-12-20T20:00:00.000Z')
    expect(closed).toMatchObject({
      status: 'closed',
      refusalCode: 'DELIVERY_BRANCH_CLOSED',
      localDate: '2026-12-20',
      localTime: '23:00:00',
    })
  })

  it('exempts an inactive or absent policy from delivery hours while active policies enforce them', async () => {
    // 00:00 UTC is 03:00 in Asia/Kuwait: outside the 10:00-23:00 calendar.
    const now = '2026-12-20T00:00:00.000Z'

    const inactive = await evaluateBranch(f.a.tenantId, f.a2.branchId, now)
    expect(inactive).toMatchObject({
      governed: false,
      policyMode: 'manual',
      status: 'exempt',
      refusalCode: null,
      acceptsOrdinaryDelivery: true,
      policyRevision: 1,
      evaluation: null,
      reason: 'inactive_policy',
    })

    const absent = await evaluateBranch(f.b.tenantId, f.b2.branchId, now)
    expect(absent).toMatchObject({
      governed: false,
      policyMode: 'manual',
      status: 'exempt',
      refusalCode: null,
      acceptsOrdinaryDelivery: true,
      policyRevision: null,
      evaluation: null,
      reason: 'inactive_policy',
    })

    const active = await evaluateBranch(f.a.tenantId, f.a1.branchId, now)
    expect(active).toMatchObject({
      governed: true,
      policyMode: 'governed',
      status: 'closed',
      refusalCode: 'DELIVERY_BRANCH_CLOSED',
      acceptsOrdinaryDelivery: false,
      policyRevision: 3,
    })
  })

  it('keeps an inactive branch exempt even without any valid time zone', async () => {
    await pg.query(
      'update branches set timezone = $1 where tenant_id = $2 and id = $3',
      ['Not/AZone', f.a.tenantId, f.a2.branchId],
    )
    await pg.query(
      'update tenants set timezone = $1 where id = $2',
      ['Nowhere/Invalid', f.a.tenantId],
    )
    const decision = await evaluateBranch(
      f.a.tenantId,
      f.a2.branchId,
      '2026-12-20T00:00:00.000Z',
    )
    expect(decision).toMatchObject({
      governed: false,
      status: 'exempt',
      refusalCode: null,
      timeZone: null,
      reason: 'inactive_policy',
    })
  })
})

describe('US5 scheduled-service rejection routes and schemas', () => {
  it('rejects POST /api/restaurant-orders with a scheduled field and creates no order', async () => {
    const before = await pg.query<{ count: number }>(
      'select count(*)::int as count from restaurant_orders where tenant_id = $1',
      [f.a.tenantId],
    )
    signIn(sessionFor(f.ownerA, f.a.tenantId, f.a.slug))
    const response = await createRestaurantOrder(new NextRequest(
      'http://localhost/api/restaurant-orders',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
          'X-PosPay-Error-Contract': '1',
        },
        body: JSON.stringify({
          orderType: 'delivery',
          posOpeningEntryId: f.a1.openingEntryId,
          deliveryAddress: 'Block 2, Street 4',
          deliveryPhone: '00123456',
          scheduledAt: '2026-12-21T12:00:00.000Z',
          items: [{
            itemId: f.a1.items.hummus.id,
            quantity: 1,
            unitPrice: '1.250',
            modifiers: [],
          }],
        }),
      },
    ))
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.details).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'scheduledAt',
        message: expect.stringContaining('DELIVERY_SCHEDULING_UNSUPPORTED'),
      }),
    ]))
    expect(body.fieldIssues).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'scheduledAt', code: 'DELIVERY_SCHEDULING_UNSUPPORTED' }),
    ]))
    const after = await pg.query<{ count: number }>(
      'select count(*)::int as count from restaurant_orders where tenant_id = $1',
      [f.a.tenantId],
    )
    expect(after.rows[0].count).toBe(before.rows[0].count)
  })

  it('rejects scheduled delivery inputs across restaurant, delivery and sale schemas', () => {
    const scheduled = '2026-12-21T12:00:00.000Z'
    type SchedulingSchema = {
      safeParse: (value: unknown) => {
        success: boolean
        error?: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string; params?: unknown }> }
      }
    }
    const schemas: Array<[string, SchedulingSchema, unknown, string]> = [
      [
        'restaurant order create',
        createRestaurantOrderSchema,
        {
          orderType: 'delivery',
          scheduledAt: scheduled,
          items: [{ itemId: f.a1.items.hummus.id, quantity: 1, unitPrice: '1.250' }],
        },
        'scheduledAt',
      ],
      [
        'restaurant order update',
        updateRestaurantOrderSchema,
        { deliveryAt: scheduled },
        'deliveryAt',
      ],
      [
        'online delivery confirmation',
        onlineDeliveryConfirmationSchema('KWD'),
        {
          expectedUpdatedAt: '2026-12-20T10:00:00.000Z',
          destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' },
          quotationFingerprint: 'quote',
          reviewedDeliveryFee: '0.750',
          scheduledFor: scheduled,
        },
        'scheduledFor',
      ],
      [
        'delivery exception with scheduled input',
        deliveryExceptionRequestSchema('KWD'),
        {
          types: ['AFTER_CLOSING'],
          reason: 'Approved',
          requestedFor: scheduled,
        },
        'requestedFor',
      ],
      [
        'offline delivery draft confirmation',
        deliveryDraftConfirmationRequestSchema('KWD'),
        {
          clientOrderId: crypto.randomUUID(),
          localRevision: 1,
          deviceId: crypto.randomUUID(),
          posProfileId: crypto.randomUUID(),
          branchId: f.a1.branchId,
          posOpeningEntryId: f.a1.openingEntryId,
          warehouseId: f.a1.warehouseId,
          destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' },
          policyMode: 'manual',
          policyRevision: null,
          feeProvenance: 'manual',
          provisionalFee: '0.750',
          manualFee: '0.750',
          scheduledServiceAt: scheduled,
          items: [{ itemId: f.a1.items.hummus.id, quantity: 1, unitPrice: '1.250' }],
        },
        'scheduledServiceAt',
      ],
      [
        'sale checkout',
        createSaleSchema,
        {
          cartItems: [],
          subtotal: 0,
          total: 0,
          scheduledAt: scheduled,
        },
        'scheduledAt',
      ],
      [
        'offline prepared order create',
        preparedBody,
        {
          operation: 'order.create',
          body: {
            orderType: 'delivery',
            deliveryAddress: 'Block 2',
            deliveryPhone: '00123456',
            scheduledAt: scheduled,
            items: [{ itemId: f.a1.items.hummus.id, quantity: 1, unitPrice: '1.250' }],
          },
        },
        'body.scheduledAt',
      ],
    ]

    for (const [label, schema, input, field] of schemas) {
      const parsed = schema.safeParse(input)
      const issue = parsed.error?.issues.find((item) => item.path.join('.') === field)
      expect({
        label,
        success: parsed.success,
        path: issue?.path.join('.'),
        message: issue?.message,
        params: issue?.params,
      }).toEqual({
        label,
        success: false,
        path: field,
        message: expect.stringContaining('DELIVERY_SCHEDULING_UNSUPPORTED'),
        params: expect.objectContaining({ code: 'DELIVERY_SCHEDULING_UNSUPPORTED' }),
      })
    }
  })

  it('preserves dispatch ETA fields and rejects scheduling in exception requests', () => {
    expect(isScheduledServiceField('estimatedDeliveryTime')).toBe(false)
    expect(isScheduledServiceField('eta')).toBe(false)
    expect(isScheduledServiceField('driverEta')).toBe(false)
    expect(isScheduledServiceField('deliveryAt')).toBe(true)
    expect(isScheduledServiceField('scheduled_at')).toBe(true)
    expect(isScheduledServiceField('preferredDeliveryDate')).toBe(false)

    const update = updateRestaurantOrderSchema.safeParse({
      expectedUpdatedAt: '2026-12-20T10:00:00.000Z',
      estimatedDeliveryTime: '2026-12-20T23:30:00.000Z',
      driverName: 'Driver',
    })
    expect(update.success).toBe(true)

    const exception = deliveryExceptionRequestSchema('KWD').safeParse({
      types: ['AFTER_CLOSING'],
      reason: 'Approved online exception',
      newFee: '0.000',
    })
    expect(exception.success).toBe(false)
    const validException = deliveryExceptionRequestSchema('KWD').safeParse({
      types: ['AFTER_CLOSING'],
      reason: 'Approved online exception',
    })
    expect(validException.success).toBe(true)
  })
})
