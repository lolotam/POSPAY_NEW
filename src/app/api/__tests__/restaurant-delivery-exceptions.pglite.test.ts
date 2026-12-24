/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantDeliveryFixture, type FixtureRole } from '@/lib/db/test-support/restaurant-delivery-fixture'
import { allocateFixture } from '@/lib/db/test-support/split-ancestry'
import { authWithCompany } from '@/lib/auth'
import { POST as create } from '@/app/api/restaurant-orders/route'
import { POST as quote } from '@/app/api/restaurant-orders/delivery-quote/route'
import { POST as confirm } from '@/app/api/restaurant-orders/[id]/confirm-delivery/route'

let pg: PGlite
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>
const oldRole = process.env.DATABASE_APP_ROLE

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return { ...clients, query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v) }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (s: { user: FixtureRole }) => s.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null), invalidateStorageCache: jest.fn(),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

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
beforeEach(() => {
  jest.useFakeTimers({ now: Date.parse('2026-12-20T12:00Z'), doNotFake: [
    'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
    'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
  ] })
})
afterEach(async () => {
  jest.useRealTimers()
  await pg.query('delete from role_permission_overrides where tenant_id=$1', [f.a.tenantId])
})

function login(actor: FixtureRole, company = f.a) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: {
    ...actor, tenantId: company.tenantId, tenantSlug: company.slug, mode: 'company',
    customRoleId: null, businessType: 'restaurant', isOwner: actor.role === 'owner',
  } })
}

function post(path: string, body: object, key = crypto.randomUUID()) {
  return new NextRequest('http://localhost/api/restaurant-orders' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

const reason = 'Private service recovery'
const fee = { types: ['FEE_CHANGE'], reason, newFee: '0.250' }
const minimum = { types: ['MINIMUM_NOT_MET'], reason: '  ' + reason + '  ' }

async function draft(small = false, outside = false, other = false) {
  const branch = other ? f.b1 : f.a1
  const company = other ? f.b : f.a
  login(company.roles.cashier, company)
  const destination = { address: 'Block 2', phone: '00123456', areaName: outside ? 'Jahra' : 'Salmiya' }
  const res = await create(post('', {
    orderType: 'delivery', posOpeningEntryId: branch.openingEntryId,
    deliveryAddress: destination.address, deliveryPhone: destination.phone,
    items: [{ itemId: branch.items.hummus.id, quantity: small ? 2 : 4, unitPrice: '1.250', modifiers: [] },
      ...(small ? [] : [{ itemId: branch.items.fattoush.id, quantity: 1, unitPrice: '1.000', modifiers: [] }])],
  }))
  expect(res.status).toBe(200)
  const { id, updatedAt } = await res.json() as { id: string; updatedAt: string }
  const quoted = await quote(post('/delivery-quote', { orderId: id, destination }))
  expect(quoted.status).toBe(200)
  const { quoteFingerprint } = await quoted.json() as { quoteFingerprint: string }
  login(company.roles.manager, company)
  return { id, expectedUpdatedAt: updatedAt, destination, quotationFingerprint: quoteFingerprint }
}

async function submit({ id, ...body }: Awaited<ReturnType<typeof draft>>, exception: object,
  reviewedDeliveryFee = '0.250', key = crypto.randomUUID()) {
  const res = await confirm(post('/' + id + '/confirm-delivery',
    { ...body, reviewedDeliveryFee, exception }, key), { params: Promise.resolve({ id }) })
  return { status: res.status, body: await res.json() }
}

async function events(id: string, tenant = f.a.tenantId) {
  return (await pg.query(
    "select user_id, metadata from activity_logs where tenant_id=$1 and entity_type='restaurant_order' and entity_id=$2 and metadata->>'operation'='delivery.exception'",
    [tenant, id],
  )).rows
}

it('records one private minimum decision by the granting actor across replay', async () => {
  const order = await draft(true)
  const key = crypto.randomUUID()
  const saved = await submit(order, minimum, '0.750', key)
  const evidence = { eligibleAmount: '2.500', minimum: '3.000', shortfall: '0.500' }
  expect(saved).toMatchObject({ status: 200, body: { deliveryTerms: {
    deliveryFee: '0.750', amountDue: '3.250', shortfall: '0.500',
    exceptions: [{ types: minimum.types, previousFee: '0.750', newFee: null, minimumWaiver: evidence }],
  } } })
  expect(JSON.stringify(saved)).not.toContain(reason)
  jest.setSystemTime(new Date('2026-12-20T20:10Z'))
  expect(await submit(order, minimum, '0.750', key)).toEqual(saved)
  expect(await events(order.id)).toEqual([{ user_id: f.managerA.id, metadata: expect.objectContaining({
    branchId: f.a1.branchId, policyRevision: 3, decisionRevision: 1, exceptionTypes: minimum.types,
    reason, currency: 'KWD', previousFee: '0.750', finalFee: '0.750', minimumWaiver: evidence,
    occurredAt: saved.body.deliveryTerms.acceptedAt,
  }) }])
})

it('requires both the minimum waiver and the fee change', async () => {
  const order = await draft(true)
  expect(await submit(order, fee)).toMatchObject({ status: 409, body: { code: 'DELIVERY_MINIMUM_NOT_MET' } })
  const types = [...minimum.types, ...fee.types]
  expect(await submit(order, { ...fee, types })).toMatchObject({ status: 200,
    body: { deliveryTerms: { amountDue: '2.750', exceptions: [{ types }] } } })
  expect(await events(order.id)).toHaveLength(1)
})

it('requires both area and cutoff and preserves the named destination', async () => {
  jest.setSystemTime(new Date('2026-12-20T19:45Z'))
  const order = await draft(false, true)
  const area = { types: ['OUT_OF_ZONE'], reason, newFee: '1.500' }
  expect(await submit(order, area, '1.500')).toMatchObject({ body: { code: 'DELIVERY_PREP_CUTOFF' } })
  const types = ['OUT_OF_ZONE', 'AFTER_CUTOFF']
  expect(await submit(order, { ...area, types }, '1.500')).toMatchObject({ status: 200,
    body: { deliveryTerms: { uncoveredDestination: 'Jahra', areaId: null, amountDue: '7.500' } } })
  expect(await events(order.id)).toMatchObject([{ metadata: {
    previousFee: null, finalFee: '1.500', exceptionTypes: types, interval: { cutoffLocal: '22:30' },
  } }])
})

it.each(['cashier', 'chef', 'waiter'] as const)('refuses %s without authority', async role => {
  const order = await draft()
  login(f.a.roles[role])
  expect(await submit(order, fee)).toMatchObject({ status: 403, body: {
    code: role === 'waiter' ? 'ORDER_TYPE_NOT_ALLOWED' : 'DELIVERY_OVERRIDE_FORBIDDEN',
  } })
  expect(await events(order.id)).toHaveLength(0)
})

it.each(['takeRestaurantOrders', 'overrideDeliveryRules'])('rechecks revoked %s', async permission => {
  const order = await draft()
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'manager',$2,false)",
    [f.a.tenantId, permission])
  expect(await submit(order, fee)).toMatchObject({ status: 403, body: { code: 'DELIVERY_OVERRIDE_FORBIDDEN' } })
  expect(await events(order.id)).toHaveLength(0)
})

it('isolates actors, orders and tariffs between companies', async () => {
  const a = await draft()
  const b = await draft(false, false, true)
  expect((await submit(a, fee)).status).toBe(404)
  expect((await submit(b, fee)).status).toBe(200)
  expect(await events(b.id, f.b.tenantId)).toMatchObject([{ user_id: f.managerB.id,
    metadata: { branchId: f.b1.branchId, previousFee: '0.900', finalFee: '0.250' } }])
  expect(await events(b.id)).toEqual([])
})

it('rejects changed order, destination, decision and unreviewed price', async () => {
  const a = await draft()
  const b = await draft()
  for (const changed of [{ ...b, quotationFingerprint: a.quotationFingerprint },
    { ...a, destination: { ...a.destination, address: 'Block 3' } }]) {
    expect(await submit(changed, fee)).toMatchObject({ status: 409, body: { code: 'DELIVERY_QUOTE_CHANGED' } })
  }
  expect(await submit(a, fee, '0.750')).toMatchObject({ body: { code: 'DELIVERY_FEE_MISMATCH' } })
  jest.setSystemTime(new Date('2026-12-20T20:10Z'))
  expect(await submit(a, fee)).toMatchObject({ status: 409, body: { code: 'DELIVERY_QUOTE_CHANGED' } })
  expect(await events(a.id)).toEqual([])
})

it.each([
  [{ reason: undefined }, 'DELIVERY_OVERRIDE_REASON_REQUIRED'],
  [{ reason: '   ' }, 'DELIVERY_OVERRIDE_REASON_REQUIRED'],
  [{ newFee: undefined }, 'DELIVERY_OVERRIDE_INVALID'],
  [{ newFee: '-1' }, 'DELIVERY_OVERRIDE_INVALID'],
  [{ newFee: '0.2501' }, 'DELIVERY_OVERRIDE_INVALID'],
  [{ scheduledAt: '2026-12-21' }, 'DELIVERY_SCHEDULING_UNSUPPORTED'],
] as const)('returns a stable refusal for %j', async (change, code) => {
  const order = await draft()
  expect(await submit(order, { ...fee, ...change })).toMatchObject({ status: 400, body: { code } })
  expect(await events(order.id)).toEqual([])
})

it.each([
  ['cashier', 'open', '2026-12-20T12:00Z', false],
  ['cashier', 'open', '2026-12-20T12:00Z', true],
  ['cashier', 'closed', '2026-12-20T20:10Z', false],
  ['cashier', 'closed', '2026-12-20T20:10Z', true],
  ['manager', 'open', '2026-12-20T12:00Z', false],
  ['manager', 'open', '2026-12-20T12:00Z', true],
  ['manager', 'closed', '2026-12-20T20:10Z', false],
  ['manager', 'closed', '2026-12-20T20:10Z', true],
  ['owner', 'open', '2026-12-20T12:00Z', false],
  ['owner', 'open', '2026-12-20T12:00Z', true],
  ['owner', 'closed', '2026-12-20T20:10Z', false],
  ['owner', 'closed', '2026-12-20T20:10Z', true],
] as const)('rejects tomorrow noon Kuwait scheduling for %s during %s hours (%s) exception=%s',
  async (role, hours, at, withException) => {
    jest.setSystemTime(new Date(at))
    const order = await draft()
    login(f.a.roles[role])
    const control = await quote(post('/delivery-quote', { orderId: order.id, destination: order.destination }))
    expect(control.status).toBe(200)
    expect(await control.json()).toMatchObject(
      hours === 'open'
        ? { outcome: 'ELIGIBLE', code: null, deliveryFee: '0.750', timeZone: 'Asia/Kuwait' }
        : { outcome: 'REJECTED', code: 'DELIVERY_BRANCH_CLOSED', closingLocal: '23:00', timeZone: 'Asia/Kuwait' },
    )
    const readOrder = async () => (await pg.query(
      'select delivery_policy_state, delivery_decision_revision, delivery_decision, delivery_fee, delivery_accepted_at, estimated_delivery_time, actual_delivery_time, sale_id, status, updated_at::text as updated_at from restaurant_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, order.id],
    )).rows
    const before = await readOrder()
    expect(before).toMatchObject([{
      delivery_policy_state: 'draft',
      delivery_decision_revision: 0,
      delivery_decision: null,
      delivery_fee: null,
      delivery_accepted_at: null,
      estimated_delivery_time: null,
      actual_delivery_time: null,
      sale_id: null,
      status: 'open',
    }])
    const exception = withException
      ? (hours === 'open' ? fee : { types: ['AFTER_CLOSING'], reason })
      : undefined
    const res = await confirm(post('/' + order.id + '/confirm-delivery', {
      expectedUpdatedAt: order.expectedUpdatedAt,
      destination: order.destination,
      quotationFingerprint: order.quotationFingerprint,
      reviewedDeliveryFee: hours === 'open' && withException ? '0.250' : '0.750',
      scheduledAt: '2026-12-21T12:00:00+03:00',
      ...(exception && { exception }),
    }), { params: Promise.resolve({ id: order.id }) })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Validation failed',
      code: 'DELIVERY_SCHEDULING_UNSUPPORTED',
      details: [{
        field: 'scheduledAt',
        message: expect.stringContaining('DELIVERY_SCHEDULING_UNSUPPORTED'),
      }],
    })
    expect(await readOrder()).toEqual(before)
    expect((await pg.query(
      'select id from kitchen_orders where tenant_id=$1 and restaurant_order_id=$2',
      [f.a.tenantId, order.id],
    )).rows).toEqual([])
    expect((await pg.query(
      'select id from sales where tenant_id=$1 and restaurant_order_id=$2',
      [f.a.tenantId, order.id],
    )).rows).toEqual([])
    expect((await pg.query(
      "select id from activity_logs where tenant_id=$1 and entity_type='restaurant_order' and entity_id=$2 and metadata->>'operation' in ('delivery.accept','delivery.exception')",
      [f.a.tenantId, order.id],
    )).rows).toEqual([])
  })

it('refuses the old decision after a basket change', async () => {
  const order = await draft()
  await pg.query('update restaurant_order_items set quantity=3 where tenant_id=$1 and order_id=$2 and item_id=$3',
    [f.a.tenantId, order.id, f.a1.items.fattoush.id])
  expect(await submit(order, fee)).toMatchObject({ status: 409, body: { code: 'DELIVERY_QUOTE_CHANGED' } })
  expect(await events(order.id)).toEqual([])
})

it('allows an explicitly granted cashier after closing without changing the ordinary fee', async () => {
  jest.setSystemTime(new Date('2026-12-20T20:10Z'))
  const order = await draft()
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'cashier','overrideDeliveryRules',true)",
    [f.a.tenantId])
  login(f.cashierA)
  expect((await submit(order, { types: ['AFTER_CLOSING'], reason }, '0.750')).status).toBe(200)
  expect(await events(order.id)).toMatchObject([{ user_id: f.cashierA.id,
    metadata: { previousFee: '0.750', finalFee: '0.750', exceptionTypes: ['AFTER_CLOSING'] } }])
})

it('preserves protected split evidence', async () => {
  const order = await draft()
  await allocateFixture(pg, order.id, f.cashierA.id)
  const readEvidence = async () => ({
    order: (await pg.query(
      'select split_mode, split_currency, split_allocation_digest, delivery_policy_state, delivery_decision_revision, delivery_decision, delivery_fee, delivery_accepted_at, updated_at::text as updated_at from restaurant_orders where tenant_id=$1 and id=$2',
      [f.a.tenantId, order.id],
    )).rows,
    parts: (await pg.query(
      'select id, part_no, mode, subtotal, discount_amount, tax_amount, tax_breakdown, tip_amount, delivery_fee, total, pending_attempt_key, pending_attempt, created_by from restaurant_bill_parts where tenant_id=$1 and order_id=$2 order by part_no',
      [f.a.tenantId, order.id],
    )).rows,
    lines: (await pg.query(
      'select id, part_id, restaurant_order_item_id, quantity_numerator, quantity_denominator, posting_quantity, gross_amount, discount_amount, tax_amount, tax_breakdown, total from restaurant_bill_part_lines where tenant_id=$1 and order_id=$2 order by part_id, restaurant_order_item_id',
      [f.a.tenantId, order.id],
    )).rows,
  })
  const before = await readEvidence()
  expect(before.order).toMatchObject([{
    split_mode: 'equal',
    split_currency: 'KWD',
    split_allocation_digest: 'a'.repeat(64),
    delivery_policy_state: 'draft',
    delivery_decision_revision: 0,
    delivery_decision: null,
    delivery_fee: null,
    delivery_accepted_at: null,
  }])
  expect(before.parts).toHaveLength(2)
  expect(before.lines).toHaveLength(4)
  expect(await submit(order, fee)).toEqual({ status: 409, body: { error: 'SPLIT_ALLOCATION_ACTIVE' } })
  expect(await readEvidence()).toEqual(before)
  expect(await events(order.id)).toEqual([])
})

it('rolls acceptance and audit back together and permits a safe retry', async () => {
  const order = await draft()
  const key = crypto.randomUUID()
  await pg.exec("alter table activity_logs add constraint refuse_exception check (metadata->>'operation' <> 'delivery.exception') not valid")
  try {
    expect((await submit(order, fee, '0.250', key)).status).toBe(500)
    expect((await pg.query('select delivery_policy_state, delivery_decision from restaurant_orders where id=$1',
      [order.id])).rows).toEqual([{ delivery_policy_state: 'draft', delivery_decision: null }])
    expect((await pg.query("select id from activity_logs where entity_id=$1 and metadata->>'operation'='delivery.accept'",
      [order.id])).rows).toEqual([])
  } finally {
    await pg.exec('alter table activity_logs drop constraint refuse_exception')
  }
  expect((await submit(order, fee, '0.250', key)).status).toBe(200)
  expect(await events(order.id)).toHaveLength(1)
})
