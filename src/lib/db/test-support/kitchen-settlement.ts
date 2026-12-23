/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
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
  // Defer the DB import until the session mock is available to withAuthTenant.
  get resolveUserIdRequired() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserIdRequired },
  get resolveUserId() { return jest.requireActual('@/lib/auth/resolve-user').resolveUserId },
  authWithCompany: jest.fn(),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null), invalidateStorageCache: jest.fn() }))
export const mockPublication = jest.fn()
jest.mock('@/lib/websocket/broadcast', () => {
  const { deferIfCollecting } = jest.requireActual<typeof import('@/lib/effects/scope')>('@/lib/effects/scope')
  function broadcast(...args:unknown[]) {
    const emit = () => mockPublication(...args)
    if (!deferIfCollecting(emit)) emit()
  }
  return { logAndBroadcast: broadcast, broadcastChange: broadcast }
})
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantFixture>>
beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantFixture(pg)
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

beforeEach(() => {
  jest.clearAllMocks()
  const user = { id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
    role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant' }
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user })
})

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

import { POST } from '@/app/api/sales/route'
import { PUT } from '@/app/api/restaurant-orders/[id]/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

async function bill() {
  const { a1, a, cashier } = f
  const id = crypto.randomUUID()
  const lineId: string = crypto.randomUUID()
  const itemId = a1.line.itemId
  const amount = '1.250'
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2', [a.tenantId, itemId])
  const result = await pg.query<{ updated_at: Date }>(`insert into restaurant_orders
    (id,tenant_id,branch_id,order_no,order_type,status,subtotal,total,created_by)
    values ($1,$2,$3,$4,'takeaway','closed',1.250,1.250,$5) returning updated_at AT TIME ZONE 'UTC' AS updated_at`, [id, a.tenantId, a1.branchId, id, cashier])
  await pg.query(`insert into restaurant_order_items(id,tenant_id,order_id,item_id,item_name,quantity,unit_price)
    values ($1,$2,$3,$4,'Hummus',1,1.250)`, [lineId, a.tenantId, id, itemId])
  return {
    restaurantOrderId: id, orderType: 'takeaway', expectedUpdatedAt: result.rows[0].updated_at.toISOString(),
    warehouseId: a1.warehouseId, posOpeningEntryId: f.openings[0].id,
    cartItems: [{ restaurantOrderItemId: lineId, itemId, name: 'Hummus', quantity: 1,
      unitPrice: amount, total: amount, modifiers: [], discount: '0.000', taxAmount: '0.000' }],
    subtotal: amount, total: amount, discount: '0.000', tax: '0.000', tipAmount: '0.000',
    payments: [{ method: 'cash', amount }],
  }
}

function request(path: string, method: string, body: object) {
  return new NextRequest('http://localhost/api/' + path, {
    method, headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
}

async function unchanged(id: string) {
  expect((await pg.query('select id from sales where tenant_id=$1 and restaurant_order_id=$2', [f.a.tenantId, id])).rows).toEqual([])
  expect((await pg.query('select total from restaurant_orders where tenant_id=$1', [f.b.tenantId])).rows)
    .toEqual([{ total: '1.250' }])
}


async function drawer(body:Awaited<ReturnType<typeof bill>>,extra:object={}){
 const id=body.restaurantOrderId
 return PUT(request('restaurant-orders/'+id,'PUT',{status:'completed',expectedUpdatedAt:body.expectedUpdatedAt,payments:body.payments,...extra}),{params:Promise.resolve({id})})
}
async function pay(body:object){return POST(request('sales','POST',body))}
export {bill,drawer,pay,request,unchanged,f,pg,PUT}
