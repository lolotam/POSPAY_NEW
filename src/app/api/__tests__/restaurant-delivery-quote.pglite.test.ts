/** @jest-environment node */
/**
 * Delivery quotation routes (spec FR-011–FR-018; plan §8.3–§8.4; T035, T038).
 *
 * Read-only routes: the authorized ordering areas of one scoped branch and the
 * authoritative quotation of a persisted draft or a proposed basket. The paired
 * scenarios prove that the persisted draft of a basket and the proposed lines
 * obtain the same commercial quotation on both surfaces.
 */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  seedRestaurantDeliveryFixture,
  type FixtureRole,
} from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'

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

import { GET as getDeliveryAreas } from '@/app/api/restaurant-orders/delivery-areas/route'
import { POST as quoteDelivery } from '@/app/api/restaurant-orders/delivery-quote/route'
import { POST as createRestaurantOrder } from '@/app/api/restaurant-orders/route'
import { DELIVERY_FIXTURE_MONEY } from '@/lib/db/test-support/restaurant-delivery-fixture'

const OPEN_NOW = new Date('2026-12-20T12:00:00.000Z') // 15:00 Asia/Kuwait
const CUTOFF_NOW = new Date('2026-12-20T19:30:00.000Z') // 22:30 Asia/Kuwait
const CLOSED_NOW = new Date('2026-12-20T20:00:00.000Z') // 23:00 Asia/Kuwait
const CLOSED_DATE_NOW = new Date('2026-12-31T12:00:00.000Z')

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>
let scopedManagerA: FixtureRole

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

function signIn(session: RouteSession | null) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
}

function fakeClock(now: Date) {
  jest.useFakeTimers({
    now: now.getTime(),
    advanceTimers: true,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  })
}

function quoteRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost/api/restaurant-orders/delivery-quote', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function postQuote(body: unknown, headers: Record<string, string> = {}) {
  const response = await quoteDelivery(quoteRequest(body, headers))
  return { response, body: await response.json() }
}

async function getAreas(query = '') {
  return getDeliveryAreas(
    new NextRequest('http://localhost/api/restaurant-orders/delivery-areas' + query),
  )
}

const A1_DESTINATION = () => ({
  areaId: f.areas.a1Active!.id,
  areaName: null,
  address: 'Block 2, Street 4',
  phone: '00123456',
  notes: null,
})

function basket(items: Array<{ itemId: string; quantity: number }>) {
  const prices = new Map<string, string>([
    [f.a1.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.a1.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
    [f.a2.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.a2.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
    [f.b1.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.b1.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
    [f.b2.items.hummus.id, DELIVERY_FIXTURE_MONEY.hummusPrice],
    [f.b2.items.fattoush.id, DELIVERY_FIXTURE_MONEY.fattoushPrice],
  ])
  return items.map((item) => ({
    ...item,
    unitPrice: prices.get(item.itemId) ?? '0.000',
    modifiers: [],
  }))
}

interface CreatedOrder {
  id: string
  updatedAt: string
  orderNo: string
  deliveryPolicyState: string
  deliveryFee: string | null
  items: Array<{ id: string }>
}

async function createDeliveryOrder(options: {
  user: FixtureRole
  tenantId: string
  tenantSlug: string
  openingEntryId: string
  items: Array<{ itemId: string; quantity: number }>
  deliveryFee?: string
  address?: string
  phone?: string
}): Promise<CreatedOrder> {
  signIn(sessionFor(options.user, options.tenantId, options.tenantSlug))
  const response = await createRestaurantOrder(new NextRequest(
    'http://localhost/api/restaurant-orders',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({
        orderType: 'delivery',
        posOpeningEntryId: options.openingEntryId,
        deliveryAddress: options.address ?? 'Block 2, Street 4',
        deliveryPhone: options.phone ?? '00123456',
        ...(options.deliveryFee !== undefined ? { deliveryFee: options.deliveryFee } : {}),
        items: basket(options.items),
      }),
    },
  ))
  const body = await response.json()
  if (!response.ok) {
    throw new Error('create order failed: ' + response.status + ' ' + JSON.stringify(body))
  }
  return body as CreatedOrder
}

function ownerA() {
  return sessionFor(f.ownerA, f.a.tenantId, f.a.slug)
}
function cashierA() {
  return sessionFor(f.cashierA, f.a.tenantId, f.a.slug)
}
function cashierB() {
  return sessionFor(f.cashierB, f.b.tenantId, f.b.slug)
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  scopedManagerA = await (async () => {
    const email = 'scoped.manager@delivery-a.test'
    const inserted = await pg.query<{ id: string }>(
      "insert into users(tenant_id, full_name, email, password_hash, role, access_mode) values ($1, 'Scoped Manager', $2, 'fixture', 'manager', 'scoped') returning id",
      [f.a.tenantId, email],
    )
    const id = inserted.rows[0].id
    await pg.query(
      'insert into user_scopes(tenant_id, user_id, branch_id) values ($1, $2, $3)',
      [f.a.tenantId, id, f.a1.branchId],
    )
    return { id, role: 'manager', name: 'Scoped Manager', email }
  })()
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(() => {
  jest.clearAllMocks()
  fakeClock(OPEN_NOW)
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe('US2 delivery areas route', () => {
  it('refuses an unauthenticated read without touching the tariff', async () => {
    signIn(null)
    const response = await getAreas('?branchId=' + f.a1.branchId)
    expect(response.status).toBe(401)
  })

  it('refuses a session without the order-taking permission', async () => {
    signIn(sessionFor(f.cashierA, f.a.tenantId, f.a.slug, { role: 'pos_user' }))
    const response = await getAreas('?branchId=' + f.a1.branchId)
    expect(response.status).toBe(403)
  })

  it('refuses the waiter order type of a delivery with the stable code', async () => {
    signIn(sessionFor(f.waiterA, f.a.tenantId, f.a.slug))
    const response = await getAreas('?branchId=' + f.a1.branchId)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  })

  it('refuses an unknown query parameter', async () => {
    signIn(ownerA())
    const response = await getAreas('?branchId=' + f.a1.branchId + '&unknown=1')
    expect(response.status).toBe(400)
  })

  it('returns only the active areas of the active governed policy of the shift branch', async () => {
    signIn(cashierA())
    const response = await getAreas('?posOpeningEntryId=' + f.a1.openingEntryId)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = await response.json()
    expect(body).toEqual({
      branchId: f.a1.branchId,
      currency: 'KWD',
      timeZone: 'Asia/Kuwait',
      policyMode: 'governed',
      policyRevision: 3,
      areas: [{
        id: f.areas.a1Active!.id,
        nameAr: 'السالمية',
        nameEn: 'Salmiya',
        fee: '0.750',
        minimumOrder: '3.000',
        freeDeliveryFrom: '8.000',
      }],
    })
  })

  it('answers manual mode with no areas for an inactive policy', async () => {
    signIn(cashierA())
    const response = await getAreas('?posOpeningEntryId=' + f.a2.openingEntryId)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      branchId: f.a2.branchId,
      policyMode: 'manual',
      policyRevision: null,
      areas: [],
    })
  })

  it('answers manual mode with no areas when the branch has no policy row', async () => {
    signIn(cashierB())
    const response = await getAreas('?posOpeningEntryId=' + f.b2.openingEntryId)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      branchId: f.b2.branchId,
      policyMode: 'manual',
      policyRevision: null,
      areas: [],
    })
  })

  it('isolates identical area labels and tariffs between tenants', async () => {
    signIn(cashierB())
    const response = await getAreas('?posOpeningEntryId=' + f.b1.openingEntryId)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({
      branchId: f.b1.branchId,
      policyMode: 'governed',
      policyRevision: 2,
    })
    expect(body.areas).toEqual([{
      id: f.areas.b1Active!.id,
      nameAr: 'السالمية',
      nameEn: 'Salmiya',
      fee: '0.900',
      minimumOrder: '2.000',
      freeDeliveryFrom: '10.000',
    }])
  })

  it('keeps a scoped person inside their permitted branch', async () => {
    signIn(sessionFor(scopedManagerA, f.a.tenantId, f.a.slug))
    const allowed = await getAreas('?branchId=' + f.a1.branchId)
    expect(allowed.status).toBe(200)
    const refused = await getAreas('?branchId=' + f.a2.branchId)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
  })

  it('conceals another tenant branch as not found', async () => {
    signIn(ownerA())
    const response = await getAreas('?branchId=' + f.b1.branchId)
    expect(response.status).toBe(404)
  })
})

describe('US2 delivery quotation route authorization and validation', () => {
  it('refuses an unauthenticated quotation', async () => {
    signIn(null)
    const { response } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }],
    })
    expect(response.status).toBe(401)
  })

  it('refuses a session without the order-taking permission', async () => {
    signIn(sessionFor(f.cashierA, f.a.tenantId, f.a.slug, { role: 'pos_user' }))
    const { response } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }],
    })
    expect(response.status).toBe(403)
  })

  it('refuses a waiter delivery quotation with the order-type code', async () => {
    signIn(sessionFor(f.waiterA, f.a.tenantId, f.a.slug))
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }],
    })
    expect(response.status).toBe(403)
    expect(body).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
  })

  it.each([
    ['empty body', {}],
    ['basket without lines', { destination: null, items: [] }],
    ['strict unknown field', { posOpeningEntryId: null, branchId: null, destination: null, baked: true, items: [{ itemId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] }],
    ['invalid manual fee precision', { destination: null, manualFee: '0.7500', items: [{ itemId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] }],
    ['negative manual fee', { destination: null, manualFee: '-1.000', items: [{ itemId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] }],
    ['discount type without value', { destination: null, discountType: 'fixed', items: [{ itemId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] }],
  ])('rejects an invalid quotation request: %s', async (_name, overrides) => {
    signIn(ownerA())
    const { response } = await postQuote(overrides)
    expect(response.status).toBe(400)
  })

  it('rejects a scheduled service input with the stable scheduling code', async () => {
    signIn(ownerA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      scheduledAt: '2026-12-21T12:00:00.000Z',
      items: [{ itemId: f.a1.items.hummus.id, quantity: 1 }],
    }, { 'X-PosPay-Error-Contract': '1' })
    expect(response.status).toBe(400)
    expect(body.details).toEqual(expect.arrayContaining([
      expect.objectContaining({
        field: 'scheduledAt',
        message: expect.stringContaining('DELIVERY_SCHEDULING_UNSUPPORTED'),
      }),
    ]))
  })

  it('answers not found for an unknown catalogue item', async () => {
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: crypto.randomUUID(), quantity: 1 }],
    })
    expect(response.status).toBe(404)
    expect(body).toMatchObject({ error: 'Item not found' })
  })

  it('refuses duplicate modifier ids on one line', async () => {
    signIn(cashierA())
    const modifierId = crypto.randomUUID()
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{
        itemId: f.a1.items.hummus.id,
        quantity: 1,
        modifiers: [{ id: modifierId }, { id: modifierId }],
      }],
    })
    expect(response.status).toBe(400)
    expect(body).toMatchObject({ error: 'Duplicate modifier' })
  })

  it('refuses a modifier that does not belong to the item of the line', async () => {
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{
        itemId: f.a1.items.hummus.id,
        quantity: 1,
        modifiers: [{ id: crypto.randomUUID() }],
      }],
    })
    expect(response.status).toBe(400)
    expect(body).toMatchObject({ error: 'Invalid modifier' })
  })
})

describe('US2 delivery quotation route evaluation', () => {
  it('returns the authoritative governed quotation from a proposed basket', async () => {
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [
        { itemId: f.a1.items.hummus.id, quantity: 4 },
        { itemId: f.a1.items.fattoush.id, quantity: 1 },
      ],
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(body).toMatchObject({
      outcome: 'ELIGIBLE',
      code: null,
      policyMode: 'governed',
      policyRevision: 3,
      currency: 'KWD',
      timeZone: 'Asia/Kuwait',
      eligibleAmount: '6.000',
      minimum: '3.000',
      shortfall: null,
      baseFee: '0.750',
      freeDeliveryFrom: '8.000',
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '6.750',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      areaId: f.areas.a1Active!.id,
      areaNameAr: 'السالمية',
      areaNameEn: 'Salmiya',
      interval: {
        localDate: '2026-12-20',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
      },
      exceptions: [],
    })
    expect(body.quoteFingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('quotes a free delivery at the threshold of the active area', async () => {
    signIn(cashierA())
    const { body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' },
      items: [
        { itemId: f.a1.items.hummus.id, quantity: 4 },
        { itemId: f.a1.items.fattoush.id, quantity: 3 },
      ],
    })
    expect(body).toMatchObject({
      outcome: 'ELIGIBLE',
      eligibleAmount: '8.000',
      ordinaryFee: '0.000',
      deliveryFee: '0.000',
      amountDue: '8.000',
      areaId: f.areas.a1Active!.id,
    })
  })

  it('rejects a basket below the minimum order with the exact shortfall', async () => {
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 2 }],
    })
    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      deliveryFee: null,
      amountDue: null,
    })
  })

  it.each([
    ['uncovered area label', { areaName: 'Farwaniya', address: 'Block 2', phone: '00123456' }, 'DELIVERY_OUT_OF_ZONE'],
    ['inactive area id', { areaId: 'inactive-area-id', address: 'Block 2', phone: '00123456' }, 'DELIVERY_OUT_OF_ZONE'],
    ['missing area', { address: 'Block 2', phone: '00123456' }, 'DELIVERY_AREA_REQUIRED'],
    ['missing address', { areaName: 'Salmiya', phone: '00123456' }, 'DELIVERY_ADDRESS_REQUIRED'],
    ['missing phone', { areaName: 'Salmiya', address: 'Block 2' }, 'DELIVERY_PHONE_REQUIRED'],
  ])('rejects a governed destination with %s', async (_name, destination, code) => {
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: code === 'DELIVERY_OUT_OF_ZONE' && 'areaId' in destination
        ? { ...destination, areaId: f.areas.a1Inactive!.id }
        : destination,
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }, { itemId: f.a1.items.fattoush.id, quantity: 1 }],
    })
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ outcome: 'REJECTED', code, deliveryFee: null, amountDue: null })
  })

  it('rejects a destination that names both a covered area and an uncovered label', async () => {
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: { ...A1_DESTINATION(), areaName: 'Farwaniya' },
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }],
    })
    expect(response.status).toBe(400)
    expect(body).toEqual({
      error: 'Validation failed',
      details: [{
        field: 'destination',
        message: 'Choose a covered area or name an uncovered destination, not both',
      }],
    })
  })

  it('rejects a quotation during the preparation cutoff of the branch', async () => {
    fakeClock(CUTOFF_NOW)
    signIn(cashierA())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }, { itemId: f.a1.items.fattoush.id, quantity: 1 }],
    })
    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      deliveryFee: null,
      amountDue: null,
    })
  })

  it('rejects a quotation after closing and on a dated closure', async () => {
    signIn(cashierA())
    fakeClock(CLOSED_NOW)
    const closed = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }],
    })
    expect(closed.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED' })

    fakeClock(CLOSED_DATE_NOW)
    const closure = await postQuote({
      posOpeningEntryId: f.a1.openingEntryId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }],
    })
    expect(closure.body).toMatchObject({ outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED' })
  })

  it('quotes the manual mode of an inactive policy with the explicit fee and a zero default', async () => {
    signIn(cashierA())
    const explicit = await postQuote({
      posOpeningEntryId: f.a2.openingEntryId,
      manualFee: '0.300',
      items: [{ itemId: f.a2.items.hummus.id, quantity: 4 }, { itemId: f.a2.items.fattoush.id, quantity: 1 }],
    })
    expect(explicit.response.status).toBe(200)
    expect(explicit.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      eligibleAmount: '6.000',
      deliveryFee: '0.300',
      amountDue: '6.300',
      areaId: null,
      minimum: null,
      baseFee: null,
    })

    const zero = await postQuote({
      posOpeningEntryId: f.a2.openingEntryId,
      items: [{ itemId: f.a2.items.hummus.id, quantity: 4 }, { itemId: f.a2.items.fattoush.id, quantity: 1 }],
    })
    expect(zero.body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      deliveryFee: '0.000',
      amountDue: '6.000',
    })
  })

  it('quotes the manual mode of a branch with no policy row', async () => {
    signIn(cashierB())
    const { response, body } = await postQuote({
      posOpeningEntryId: f.b2.openingEntryId,
      manualFee: '0.500',
      items: [{ itemId: f.b2.items.hummus.id, quantity: 4 }, { itemId: f.b2.items.fattoush.id, quantity: 1 }],
    })
    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '0.500',
      amountDue: '6.500',
    })
  })

  it('isolates the tariff of another tenant with identical area labels', async () => {
    signIn(cashierB())
    const { body } = await postQuote({
      posOpeningEntryId: f.b1.openingEntryId,
      destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' },
      items: [{ itemId: f.b1.items.hummus.id, quantity: 4 }, { itemId: f.b1.items.fattoush.id, quantity: 1 }],
    })
    expect(body).toMatchObject({
      outcome: 'ELIGIBLE',
      policyRevision: 2,
      areaId: f.areas.b1Active!.id,
      baseFee: '0.900',
      deliveryFee: '0.900',
      amountDue: '6.900',
    })
  })

  it('keeps a scoped person inside their permitted branch for a quotation', async () => {
    signIn(sessionFor(scopedManagerA, f.a.tenantId, f.a.slug))
    const allowed = await postQuote({
      branchId: f.a1.branchId,
      destination: A1_DESTINATION(),
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }, { itemId: f.a1.items.fattoush.id, quantity: 1 }],
    })
    expect(allowed.response.status).toBe(200)
    expect(allowed.body).toMatchObject({ outcome: 'ELIGIBLE', deliveryFee: '0.750' })

    const refused = await postQuote({
      branchId: f.a2.branchId,
      items: [{ itemId: f.a2.items.hummus.id, quantity: 4 }],
    })
    expect(refused.response.status).toBe(403)
    expect(refused.body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
  })

  it('conceals another tenant order as not found', async () => {
    const foreign = await createDeliveryOrder({
      user: f.cashierB,
      tenantId: f.b.tenantId,
      tenantSlug: f.b.slug,
      openingEntryId: f.b1.openingEntryId,
      items: [{ itemId: f.b1.items.hummus.id, quantity: 4 }],
    })
    signIn(ownerA())
    const { response, body } = await postQuote({
      orderId: foreign.id,
      destination: A1_DESTINATION(),
    })
    expect(response.status).toBe(404)
    expect(body).toMatchObject({ error: 'Restaurant order not found' })
  })

  it('refuses to quote a persisted order that is not a delivery order', async () => {
    signIn(cashierA())
    const created = await createRestaurantOrder(new NextRequest('http://localhost/api/restaurant-orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        orderType: 'takeaway',
        posOpeningEntryId: f.a1.openingEntryId,
        items: basket([{ itemId: f.a1.items.hummus.id, quantity: 1 }]),
      }),
    }))
    const order = await created.json()
    expect(created.ok).toBe(true)
    signIn(ownerA())
    const { response, body } = await postQuote({ orderId: order.id, destination: A1_DESTINATION() })
    expect(response.status).toBe(409)
    expect(body).toMatchObject({ error: 'Order is not a delivery order' })
  })

  it('is read-only: quoting a persisted draft writes no row and changes no order field', async () => {
    const order = await createDeliveryOrder({
      user: f.cashierA,
      tenantId: f.a.tenantId,
      tenantSlug: f.a.slug,
      openingEntryId: f.a1.openingEntryId,
      items: [
        { itemId: f.a1.items.hummus.id, quantity: 4 },
        { itemId: f.a1.items.fattoush.id, quantity: 1 },
      ],
    })
    const snapshot = async () => {
      const orders = await pg.query<{ count: number }>(
        'select count(*)::int as count from restaurant_orders where tenant_id = $1',
        [f.a.tenantId],
      )
      const items = await pg.query<{ count: number }>(
        'select count(*)::int as count from restaurant_order_items where tenant_id = $1',
        [f.a.tenantId],
      )
      const kitchen = await pg.query<{ count: number }>(
        'select count(*)::int as count from kitchen_orders where tenant_id = $1',
        [f.a.tenantId],
      )
      const logs = await pg.query<{ count: number }>(
        'select count(*)::int as count from activity_logs where tenant_id = $1',
        [f.a.tenantId],
      )
      const row = await pg.query<{ updated_at: string; delivery_policy_state: string; delivery_fee: string | null }>(
        'select updated_at::text as updated_at, delivery_policy_state, delivery_fee from restaurant_orders where tenant_id = $1 and id = $2',
        [f.a.tenantId, order.id],
      )
      return { orders: orders.rows[0].count, items: items.rows[0].count, kitchen: kitchen.rows[0].count, logs: logs.rows[0].count, row: row.rows[0] }
    }
    const before = await snapshot()
    signIn(ownerA())
    const { response, body } = await postQuote({ orderId: order.id, destination: A1_DESTINATION() })
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ outcome: 'ELIGIBLE', deliveryFee: '0.750', amountDue: '6.750' })
    const after = await snapshot()
    expect(after).toEqual(before)
    expect(after.row).toMatchObject({ delivery_policy_state: 'draft', delivery_fee: null })
  })

  it('keeps the read-only quote identical on repeated requests', async () => {
    signIn(ownerA())
    const order = await createDeliveryOrder({
      user: f.cashierA,
      tenantId: f.a.tenantId,
      tenantSlug: f.a.slug,
      openingEntryId: f.a1.openingEntryId,
      items: [{ itemId: f.a1.items.hummus.id, quantity: 4 }, { itemId: f.a1.items.fattoush.id, quantity: 1 }],
    })
    signIn(ownerA())
    const first = await postQuote({ orderId: order.id, destination: A1_DESTINATION() })
    const second = await postQuote({ orderId: order.id, destination: A1_DESTINATION() })
    expect(first.response.status).toBe(200)
    expect(second.response.status).toBe(200)
    expect(second.body).toEqual(first.body)
  })
})

describe('US2 paired persisted draft and proposed basket quotations', () => {
  type BranchKey = 'a1' | 'a2'
  interface PairedScenario {
    name: string
    branch: BranchKey
    hummus: number
    fattoush: number
    destination: 'area' | 'uncovered' | null
    deliveryFee?: string
    manualFee?: string
    now?: Date
    expected: Record<string, unknown>
  }

  const PAIRED_SCENARIOS: PairedScenario[] = [
    {
      name: 'governed eligible active area',
      branch: 'a1',
      hummus: 4,
      fattoush: 1,
      destination: 'area',
      expected: { outcome: 'ELIGIBLE', eligibleAmount: '6.000', deliveryFee: '0.750', amountDue: '6.750' },
    },
    {
      name: 'governed free delivery at the threshold',
      branch: 'a1',
      hummus: 4,
      fattoush: 3,
      destination: 'area',
      expected: { outcome: 'ELIGIBLE', eligibleAmount: '8.000', ordinaryFee: '0.000', deliveryFee: '0.000', amountDue: '8.000' },
    },
    {
      name: 'governed below minimum',
      branch: 'a1',
      hummus: 2,
      fattoush: 0,
      destination: 'area',
      expected: { outcome: 'REJECTED', code: 'DELIVERY_MINIMUM_NOT_MET', minimum: '3.000', shortfall: '0.500' },
    },
    {
      name: 'governed uncovered destination',
      branch: 'a1',
      hummus: 4,
      fattoush: 1,
      destination: 'uncovered',
      expected: { outcome: 'REJECTED', code: 'DELIVERY_OUT_OF_ZONE' },
    },
    {
      name: 'governed cutoff',
      branch: 'a1',
      hummus: 4,
      fattoush: 1,
      destination: 'area',
      now: CUTOFF_NOW,
      expected: { outcome: 'REJECTED', code: 'DELIVERY_PREP_CUTOFF', cutoffLocal: '22:30' },
    },
    {
      name: 'inactive policy manual explicit fee',
      branch: 'a2',
      hummus: 4,
      fattoush: 1,
      destination: null,
      deliveryFee: '0.300',
      manualFee: '0.300',
      expected: { outcome: 'ELIGIBLE', policyMode: 'manual', deliveryFee: '0.300', amountDue: '6.300' },
    },
  ]

  function itemsFor(branch: BranchKey, hummus: number, fattoush: number) {
    const catalog = branch === 'a1' ? f.a1 : f.a2
    const items: Array<{ itemId: string; quantity: number }> = []
    if (hummus > 0) items.push({ itemId: catalog.items.hummus.id, quantity: hummus })
    if (fattoush > 0) items.push({ itemId: catalog.items.fattoush.id, quantity: fattoush })
    return items
  }

  function destinationFor(kind: 'area' | 'uncovered' | null) {
    if (kind === 'area') return A1_DESTINATION()
    if (kind === 'uncovered') {
      return { areaId: null, areaName: 'Farwaniya', address: 'Block 2', phone: '00123456', notes: null }
    }
    return null
  }

  const PAIRED_CASES = PAIRED_SCENARIOS.map((scenario): [string, PairedScenario] => [scenario.name, scenario])

  it.each(PAIRED_CASES)('pairs the draft and proposed quotations: %s', async (_name, scenario) => {
    if (scenario.now) fakeClock(scenario.now)
    const openingEntryId = scenario.branch === 'a1' ? f.a1.openingEntryId : f.a2.openingEntryId
    const items = itemsFor(scenario.branch, scenario.hummus, scenario.fattoush)
    const destination = destinationFor(scenario.destination)
    const order = await createDeliveryOrder({
      user: f.cashierA,
      tenantId: f.a.tenantId,
      tenantSlug: f.a.slug,
      openingEntryId,
      items,
      ...(scenario.deliveryFee !== undefined ? { deliveryFee: scenario.deliveryFee } : {}),
    })
    signIn(ownerA())
    const persisted = await postQuote({
      orderId: order.id,
      ...(destination ? { destination } : {}),
    })
    expect(persisted.response.status).toBe(200)
    expect(persisted.body).toMatchObject(scenario.expected)

    signIn(cashierA())
    const proposed = await postQuote({
      posOpeningEntryId: openingEntryId,
      items,
      ...(destination ? { destination } : {}),
      ...(scenario.manualFee !== undefined ? { manualFee: scenario.manualFee } : {}),
    })
    expect(proposed.response.status).toBe(200)
    expect(proposed.body).toMatchObject(scenario.expected)

    const strip = (quotation: Record<string, unknown>) => {
      const { quoteFingerprint: _fingerprint, ...rest } = quotation
      return rest
    }
    expect(strip(proposed.body)).toEqual(strip(persisted.body))
    expect(persisted.body.quoteFingerprint).not.toBe(proposed.body.quoteFingerprint)
  })
})
