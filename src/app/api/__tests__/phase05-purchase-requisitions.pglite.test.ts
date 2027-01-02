/** @jest-environment node */

import assert from 'node:assert/strict'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { POST as createRequisition } from '@/app/api/purchase-requisitions/route'
import { GET as getRequisition, PUT as updateRequisition } from '@/app/api/purchase-requisitions/[id]/route'
import { POST as submitRequisition } from '@/app/api/purchase-requisitions/[id]/submit/route'
import { POST as approveRequisition } from '@/app/api/purchase-requisitions/[id]/approve/route'
import { POST as convertRequisition } from '@/app/api/purchase-requisitions/[id]/convert-to-po/route'
import { closeAllPools, withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const id = (n: number) => `05060000-0000-4000-8000-${String(n).padStart(12, '0')}`
const owner = { id: id(2), tenantId: id(1), role: 'owner' } as const
const cashier = { id: id(3), tenantId: id(1), role: 'cashier' } as const
const otherOwner = { id: id(102), tenantId: id(101), role: 'owner' } as const
const warehouseId = id(6)
const itemId = id(7)
const supplierId = id(8)
let actor: typeof owner | typeof cashier | typeof otherOwner = owner
let pg: Awaited<ReturnType<typeof createMigratedPglite>>

jest.mock('@/lib/db/pool', () => {
  const getPool = () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      async query(...args: Parameters<Awaited<ReturnType<typeof pool.connect>>['query']>) {
        const client = await pool.connect()
        try {
          return await client.query(...args)
        } finally {
          client.release()
        }
      },
    }
  }
  return { getSharedPool: getPool, getTenantPool: getPool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: {
    ...actor, mode: 'company', businessType: 'salon', isOwner: actor.role === 'owner',
  } }),
  resolveUserId: async () => actor.id,
  resolveUserIdRequired: async () => actor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))

const root = 'http://localhost/api/purchase-requisitions'
const context = (id: string) => ({ params: Promise.resolve({ id }) })
const request = (path: string, method: 'GET' | 'POST' | 'PUT', body?: unknown) =>
  new NextRequest(`${root}${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })

async function openRequisition() {
  const created = await createRequisition(request('', 'POST', {
    items: [{ itemId, warehouseId, itemName: 'Synthetic consumable', quantity: 5, estimatedUnitPrice: 1.25 }],
  }))
  assert.ok(created, 'Create requisition must return a response')
  expect(created.status).toBe(201)
  const body: { id: string; status: string } = await created.json()
  expect(body.status).toBe('draft')
  const submitted = await submitRequisition(request(`/${body.id}/submit`, 'POST'), context(body.id))
  assert.ok(submitted, 'Submit requisition must return a response')
  expect(submitted.status).toBe(200)
  return body.id
}

async function readRequisition(id: string) {
  const response = await getRequisition(request(`/${id}`, 'GET'), context(id))
  assert.ok(response, 'Read requisition must return a response')
  expect(response.status).toBe(200)
  return response.json()
}

async function inventoryState() {
  return withoutTenant(async tx => {
    const stock = await tx.select({ current: schema.warehouseStock.currentStock }).from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.tenantId, owner.tenantId))
    const orders = await tx.select({ id: schema.purchaseOrders.id }).from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.tenantId, owner.tenantId))
    const receipts = await tx.select({ id: schema.purchaseReceipts.id }).from(schema.purchaseReceipts)
      .where(eq(schema.purchaseReceipts.tenantId, owner.tenantId))
    const movements = await tx.select({ id: schema.stockMovements.id }).from(schema.stockMovements)
      .where(eq(schema.stockMovements.tenantId, owner.tenantId))
    return { stock, orders, receipts, movements }
  })
}

const initialInventory = { stock: [{ current: '10.000' }], orders: [], receipts: [], movements: [] }

describe('S025 salon purchase requisition workflow (PGlite)', () => {
  const originalRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pg = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    await withoutTenant(async tx => {
      for (const [member, slug] of [[owner, 'phase05-requests'], [otherOwner, 'phase05-other']] as const) {
        const email = `${slug}@example.com`
        await tx.insert(schema.tenants).values({ id: member.tenantId, slug, name: slug, email, currency: 'KWD' })
        await tx.insert(schema.users).values({ ...member, email, fullName: 'Synthetic owner', passwordHash: 'fixture-only', accessMode: 'company', isActive: true })
      }
      const { tenantId } = owner
      await tx.insert(schema.users).values({ ...cashier, email: 'phase05-cashier@example.com', fullName: 'Synthetic cashier', passwordHash: 'fixture-only', accessMode: 'company', isActive: true })
      await tx.insert(schema.activities).values({ id: id(4), tenantId, name: 'Salon', businessType: 'salon', isDefault: true })
      await tx.insert(schema.branches).values({ id: id(5), tenantId, activityId: id(4), code: 'A', name: 'A', isDefault: true })
      await tx.insert(schema.warehouses).values({ id: warehouseId, branchId: id(5), tenantId, code: 'A', name: 'A' })
      await tx.insert(schema.items).values({ id: itemId, tenantId, name: 'Synthetic consumable', kind: 'product', trackStock: true })
      await tx.insert(schema.warehouseStock).values({ tenantId, warehouseId, itemId, currentStock: '10.000' })
      await tx.insert(schema.suppliers).values({ id: supplierId, tenantId, name: 'Synthetic supplier' })
    })
  }, 240_000)

  beforeEach(() => { actor = owner })

  afterAll(async () => {
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
    __resetAppRoleCheckForTests()
    await closeAllPools()
    if (pg) await pg.close()
  })

  it('submits five units without receiving stock; approval by a cashier is denied', async () => {
    const id = await openRequisition()
    actor = cashier
    const approval = await approveRequisition(request(`/${id}/approve`, 'POST', {}), context(id))
    assert.ok(approval, 'Approve requisition must return a response')
    expect(approval.status).toBe(403)
    actor = owner
    expect(await readRequisition(id)).toMatchObject({
      status: 'pending_approval', requestedBy: owner.id, approvedBy: null,
      items: [{ itemId, quantity: '5.000', orderedQuantity: '0.000' }],
    })
    expect(await inventoryState()).toEqual(initialInventory)
    actor = otherOwner
    const foreign = await getRequisition(request(`/${id}`, 'GET'), context(id))
    assert.ok(foreign, 'Read requisition from another company must return a response')
    expect(foreign.status).toBe(404)
  })

  it('cancels a request awaiting approval and refuses repeated PO conversion without side effects', async () => {
    const id = await openRequisition()
    const cancellationReason = 'Synthetic request no longer needed'
    const cancellation = await updateRequisition(request(`/${id}`, 'PUT', {
      status: 'cancelled', cancellationReason,
    }), context(id))
    assert.ok(cancellation, 'Cancel requisition must return a response')
    const persisted = await readRequisition(id)
    const attempts: number[] = []
    for (let count = 0; count < 2; count++) {
      const response = await convertRequisition(request(`/${id}/convert-to-po`, 'POST', {
        supplierId, warehouseId,
      }), context(id))
      assert.ok(response, 'Convert requisition must return a response')
      attempts.push(response.status)
    }
    expect(attempts).toEqual([400, 400])
    expect(await inventoryState()).toEqual(initialInventory)
    expect({ http: cancellation.status, status: persisted.status, reason: persisted.cancellationReason }).toEqual({
      http: 200, status: 'cancelled', reason: cancellationReason,
    })
  })
})
