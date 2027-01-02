/** @jest-environment node */

import assert from 'node:assert/strict'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { POST as createCount } from '@/app/api/stock-takes/route'
import { GET as getCount, PUT as updateCount } from '@/app/api/stock-takes/[id]/route'
import { PUT as countItems } from '@/app/api/stock-takes/[id]/items/route'
import { POST as completeCount } from '@/app/api/stock-takes/[id]/complete/route'
import { closeAllPools, withoutTenant } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const id = (n: number) => `05050000-0000-4000-8000-${String(n).padStart(12, '0')}`
const owner = { tenantId: id(1), id: id(2), role: 'owner' as const }
const foreignOwner = { tenantId: id(101), id: id(102), role: 'owner' as const }
const warehouseId = id(5)
const branchId = id(4)
const itemId = id(6)
let actor = owner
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
  authWithCompany: async () => ({ user: { ...actor, mode: 'company', businessType: 'salon', isOwner: true } }),
  resolveUserId: async () => actor.id,
  resolveUserIdRequired: async () => actor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/accounting/validate-config', () => ({ requireAccountingConfig: jest.fn(async () => null) }))

const root = 'http://localhost/api/stock-takes'
const request = (path: string, method: 'GET' | 'PUT' | 'POST', body?: unknown) =>
  new NextRequest(`${root}${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })
const context = (id: string) => ({ params: Promise.resolve({ id }) })

async function snapshot() {
  return withoutTenant(async tx => {
    const stock = await tx.select({ quantity: schema.warehouseStock.currentStock }).from(schema.warehouseStock)
      .where(eq(schema.warehouseStock.warehouseId, warehouseId))
    const movements = await tx.select({
      branchId: schema.stockMovements.branchId,
      warehouseId: schema.stockMovements.warehouseId,
      itemId: schema.stockMovements.itemId,
      referenceId: schema.stockMovements.referenceId,
      referenceType: schema.stockMovements.referenceType,
      type: schema.stockMovements.type,
      quantity: schema.stockMovements.quantity,
      notes: schema.stockMovements.notes,
    }).from(schema.stockMovements).where(eq(schema.stockMovements.itemId, itemId))
    return { stock, movements }
  })
}

describe('S005 salon stock count completion and retry (PGlite)', () => {
  const originalRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pg = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    await withoutTenant(async tx => {
      for (const [member, slug] of [[owner, 'phase05-count'], [foreignOwner, 'phase05-other-count']] as const) {
        const email = `${slug}@example.com`
        await tx.insert(schema.tenants).values({ id: member.tenantId, slug, name: slug, email, currency: 'KWD' })
        await tx.insert(schema.users).values({ ...member, email, fullName: 'Synthetic owner', passwordHash: 'fixture-only', accessMode: 'company', isActive: true })
      }
      const { tenantId } = owner
      await tx.insert(schema.activities).values({ id: id(3), tenantId, name: 'Salon', businessType: 'salon', isDefault: true })
      await tx.insert(schema.branches).values({ id: branchId, tenantId, activityId: id(3), code: 'A', name: 'A', isDefault: true })
      await tx.insert(schema.warehouses).values({ id: warehouseId, branchId, tenantId, code: 'A', name: 'A' })
      await tx.insert(schema.items).values({ id: itemId, tenantId, name: 'Synthetic consumable', kind: 'product', trackStock: true, costPrice: '0.000' })
      await tx.insert(schema.warehouseStock).values({ tenantId, warehouseId, itemId, currentStock: '10.000' })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
    __resetAppRoleCheckForTests()
    await closeAllPools()
    if (pg) await pg.close()
  })

  it('posts the shortage exactly once and leaves the completed count intact on repeat', async () => {
    const created = await createCount(request('', 'POST', { warehouseId }))
    assert.ok(created, 'Expected the stock take create route to return a response')
    expect(created.status).toBe(201)
    const { id, countNo }: { id: string; countNo: string } = await created.json()
    const readCount = () => getCount(request(`/${id}`, 'GET'), context(id))
    const complete = () => completeCount(request(`/${id}/complete`, 'POST'), context(id))
    const draft = await readCount()
    expect(draft.status).toBe(200)
    const original = await draft.json()
    expect(original).toMatchObject({ status: 'draft', items: [{ itemId, expectedQuantity: '10.000' }] })
    const updated = await updateCount(request(`/${id}`, 'PUT', { status: 'in_progress' }), context(id))
    assert.ok(updated, 'Expected the stock take update route to return a response')
    expect(updated.status).toBe(200)
    const counted = await countItems(request(`/${id}/items`, 'PUT', {
      items: [{ itemId: original.items[0].id, countedQuantity: 8 }],
    }), context(id))
    assert.ok(counted, 'Expected the stock take item update route to return a response')
    expect(counted.status).toBe(200)
    expect(await snapshot()).toEqual({ stock: [{ quantity: '10.000' }], movements: [] })

    actor = foreignOwner
    try {
      expect((await complete()).status).toBe(404)
    } finally {
      actor = owner
    }
    expect(await snapshot()).toEqual({ stock: [{ quantity: '10.000' }], movements: [] })
    const applied = await complete()
    expect(applied.status).toBe(200)
    expect(await applied.json()).toMatchObject({ success: true, adjustmentCount: 1 })
    const posted = await snapshot()
    expect(posted).toEqual({ stock: [{ quantity: '8.000' }], movements: [{
      branchId, warehouseId, itemId, referenceId: id, referenceType: 'stock_take',
      type: 'adjustment', quantity: '2.000', notes: `Stock take ${countNo}: shortage of 2 units`,
    }] })
    expect((await complete()).status).toBe(400)
    expect(await snapshot()).toEqual(posted)
    const final = await readCount()
    expect(final.status).toBe(200)
    expect(await final.json()).toMatchObject({
      status: 'completed', approvedBy: owner.id,
      items: [{ itemId, countedQuantity: '8.000', variance: '-2.000' }],
    })
  })
})
