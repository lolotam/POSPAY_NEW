/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { Pool } from 'pg'
import type { PGlite } from '@electric-sql/pglite'
import { createUomTenant, seedReferenceFixture, setStock } from '../test-support/fixtures'
import { POST as order } from '@/app/api/purchase-orders/route'
import { PUT as change } from '@/app/api/purchase-orders/[id]/route'
import { POST as receive } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as bill } from '@/app/api/purchase-orders/[id]/create-invoice/route'


import { authWithCompany } from '@/lib/auth'

let mockPool: unknown
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool, getTenantPool: () => mockPool }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))

const request = (body: object, key?: string) => new NextRequest('http://localhost/api', {
  method: 'POST', body: JSON.stringify({ uomContractVersion: 1, ...body }),
  headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
})

// TEST_PG_URL must point at a migrated disposable local test database.
const url = process.env.TEST_PG_URL
const race = url ? test : test.skip
race('last receipt and last invoice serialize under the PO lock', async () => {
  const target = new URL(url!)
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(target.hostname)
  expect(target.pathname).toMatch(/test|disposable/i)
  const pool = new Pool({ connectionString: url, max: 5 })
  mockPool = pool
  const role = process.env.DATABASE_APP_ROLE
  process.env.DATABASE_APP_ROLE = 'app_user'
  const client = await pool.connect()
  try {
    const pg = { query: client.query.bind(client), transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      await client.query('BEGIN')
      try { const value = await fn(client); await client.query('COMMIT'); return value }
      catch (e) { await client.query('ROLLBACK'); throw e }
    } } as unknown as PGlite
    const a = await createUomTenant(pg, 'race-' + randomUUID())
    const w = await seedReferenceFixture(pg, a, 'W')
    const { tenantId, warehouseId, supplierId } = a
    await setStock(pg, tenantId, warehouseId, w.itemId, '0')
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      ...a, id: a.userId, name: 'Owner', email: 'owner@example.test', role: 'owner', accountId: null,
      mode: 'company', isOwner: true, isSuperAdmin: false, tenantName: a.slug, tenantSlug: a.slug,
      aiEnabled: false, businessType: 'retail',
    } })
    const carton = { itemUnitId: w.cartonMappingId, unitVersion: 1 }
    const line = { ...carton, itemId: w.itemId, itemName: 'W', quantity: '10', unitPrice: '6' }
    const doc = { warehouseId, supplierId, items: [line] }
    const setup = async (quantity: string) => {
      const { id } = await (await order(request({ ...doc, items: [{ ...line, quantity }] })))!.json()
      const ctx = { params: Promise.resolve({ id }) }
      for (const status of ['submitted', 'confirmed']) expect((await change(request({ status }), ctx))!.status).toBe(200)
      const itemId = (await client.query('select id from purchase_order_items where tenant_id=$1 and purchase_order_id=$2', [tenantId, id])).rows[0].id
      const accept = (receivedQuantity: string) => receive(request({ updateStock: true, items: [{ ...carton, itemId, receivedQuantity }] }), ctx)
      const invoice = (source: string, baseQuantity: string) => bill(request({ items: [{ purchaseReceiptItemId: source, baseQuantity }] }, randomUUID()), ctx)
      return { accept, invoice, id }
    }
    const compete = async (attempt: () => Promise<Response | undefined>, code: string) => {
      const responses = await Promise.all([attempt(), attempt()])
      expect(responses.map(r => r!.status).sort()).toEqual([200, 400])
      expect((await responses.find(r => r!.status === 400)!.json()).code).toBe(code)
      return responses.find(r => r!.status === 200)!.json()
    }
    const one = await setup('1')
    await compete(() => one.accept('1'), 'UOM_RECEIPT_OVER_QUANTITY')
    const stock = async () => (await client.query('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', [tenantId, w.itemId])).rows[0].current_stock
    expect(await stock()).toBe('24.000')
    expect((await client.query('select commercial_value from item_cost_history where tenant_id=$1 and item_id=$2', [tenantId, w.itemId])).rows).toEqual([{ commercial_value: '6.000' }])
    await setStock(pg, tenantId, warehouseId, w.itemId, '0')
    const ten = await setup('10')
    const source = async (count: string) => (await (await ten.accept(count))!.json()).receivedItems[0].id
    expect((await ten.invoice(await source('4'), '96'))!.status).toBe(200)
    const last = await source('6')
    expect((await compete(() => ten.invoice(last, '144'), 'UOM_INVOICE_OVER_QUANTITY')).purchase.total).toBe('36.000')
    expect(await stock()).toBe('240.000')
    expect((await client.query('select sum(total) as total from purchases where tenant_id=$1 and purchase_order_id=$2', [tenantId, ten.id])).rows[0].total).toBe('60.000')
  } finally {
    client.release()
    await pool.end()
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
  }
}, 120000)
