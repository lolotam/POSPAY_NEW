/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const SUPPLIER_ID = '33333333-3333-4333-8333-333333333333'
const WAREHOUSE_ID = '44444444-4444-4444-8444-444444444444'
const ITEM_ID = 'abcdef55-5555-4555-8555-555555555555'
const OTHER_TENANT_ID = '66666666-6666-4666-8666-666666666666'
const OTHER_ITEM_ID = '77777777-7777-4777-8777-777777777777'

jest.mock('@/lib/db', () => {
  const { setRequestScope, COMPANY_SCOPE } = jest.requireActual<
    typeof import('@/lib/branches/scope')
  >('@/lib/branches/scope')
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  const session = {
    user: {
      id: USER_ID,
      email: 'buyer@example.com',
      name: 'Buyer',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'purchase-batch-store',
      tenantName: 'Purchase Batch Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }

  return {
    db: dbProxy,
    withAuthTenant: jest.fn(
      async (cb: (sess: unknown, db: unknown) => Promise<unknown>) => {
        setRequestScope(session, COMPANY_SCOPE)
        return cb(session, getTestDb())
      }
    ),
    withAuthTenantTransaction: jest.fn(
      async (cb: (sess: unknown, tx: unknown) => Promise<unknown>) => {
        // Station 1.9: the production helper loads the branch scope of the person
        // and keeps it on the session. This mock replaces that helper, so it has
        // to set the scope itself, otherwise the strict `scopeOf` refuses the request.
        setRequestScope(session, COMPANY_SCOPE)
        return getTestDb().transaction((tx) => cb(session, tx) as never)
      }
    ),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postPurchaseToGL: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { POST as addPurchaseItem } from '@/app/api/purchases/[id]/items/route'
import { POST as createPurchase } from '@/app/api/purchases/route'
import { POST as createInvoiceFromOrder } from '@/app/api/purchase-orders/[id]/create-invoice/route'
import { POST as returnPurchase } from '@/app/api/purchases/[id]/return/route'
import { POST as addOrderItem } from '@/app/api/purchase-orders/[id]/items/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock

describe('R33: purchase draft line name (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined
        )

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Purchase Batch Store',
      slug: 'purchase-batch-store',
      email: 'purchase-batch@example.com',
      currency: 'SAR',
    })
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'buyer@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Buyer',
      role: 'owner',
    })
    await testDb.insert(schema.suppliers).values({
      id: SUPPLIER_ID,
      tenantId: TENANT_ID,
      name: 'Supplier One',
      balance: '1.00',
    })
    await testDb.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })
    await testDb.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Washer',
      sku: 'WASH-1',
      sellingPrice: '1.00',
      costPrice: '0.33',
      trackStock: true,
    })
    await testDb.insert(schema.tenants).values({
      id: OTHER_TENANT_ID, name: 'Other', slug: 'other-store', email: 'other@example.com', currency: 'SAR',
    })
    await testDb.insert(schema.items).values({
      id: OTHER_ITEM_ID, tenantId: OTHER_TENANT_ID, name: 'Foreign', sellingPrice: '1.00', costPrice: '1.00',
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: USER_ID, email: 'buyer@example.com', name: 'Buyer', role: 'owner',
        tenantId: TENANT_ID, tenantSlug: 'purchase-batch-store', tenantName: 'Purchase Batch Store',
        businessType: 'retail', aiEnabled: false, isSuperAdmin: false, isOwner: true, mode: 'company' as const,
      },
    })
  })

  async function clearDocuments() {
    await testDb.delete(schema.supplierBalanceAudit)
    await testDb.delete(schema.stockMovements)
    await testDb.delete(schema.purchaseItems)
    await testDb.delete(schema.purchases)
    await testDb.delete(schema.purchaseOrderItems)
    await testDb.delete(schema.purchaseOrders)
  }

  // Some routes are typed to return `Response | undefined`.
  function responseOf(res: Response | undefined): Response {
    if (!res) throw new Error('The route returned no response')
    return res
  }

  async function draft() {
    await clearDocuments()
    const [p] = await testDb.insert(schema.purchases).values({
      tenantId: TENANT_ID, branchId: BRANCH_ID, purchaseNo: 'PI-0001',
      supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID,
      subtotal: '0', taxAmount: '0', total: '0', status: 'draft', isReturn: false,
    }).returning()
    return p
  }

  async function post(purchaseId: string, itemName?: string) {
    const req = new NextRequest(`http://localhost/api/purchases/${purchaseId}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemId: ITEM_ID, itemName, quantity: 1, unitPrice: 1, tax: 0 }),
    })
    return addPurchaseItem(req, { params: Promise.resolve({ id: purchaseId }) })
  }

  it.each([
    ['the catalogue name', 'Washer'],
    ['the item id as the name', ITEM_ID],
    ['no name', undefined],
    ['the item id in upper case as the name', ITEM_ID.toUpperCase()],
  ])('a draft line added with %s stores the catalogue name', async (_label, sent) => {
    const p = await draft()
    const res = await post(p.id, sent)
    expect(responseOf(res).status).toBe(200)
    const lines = await testDb.select().from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.purchaseId, p.id))
    expect(lines.map((l) => l.itemName)).toEqual(['Washer'])
  })

  it('a free-text draft line without a name is refused', async () => {
    const p = await draft()
    const req = new NextRequest(`http://localhost/api/purchases/${p.id}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ quantity: 1, unitPrice: 1 }),
    })
    const res = await addPurchaseItem(req, { params: Promise.resolve({ id: p.id }) })
    expect(responseOf(res).status).toBe(400)
  })

  it('a new invoice whose linked line carries the item id stores the catalogue name', async () => {
    await clearDocuments()
    const req = new NextRequest('http://localhost/api/purchases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
        items: [{ itemId: ITEM_ID, itemName: ITEM_ID, quantity: 1, unitPrice: 1 }],
      }),
    })
    const res = await createPurchase(req)
    expect(responseOf(res).status).toBe(200)
    const lines = await testDb.select().from(schema.purchaseItems)
    expect(lines.map((l) => l.itemName)).toEqual(['Washer'])
  })

  it('an item id in upper case is found in the catalogue', async () => {
    const p = await draft()
    const req = new NextRequest(`http://localhost/api/purchases/${p.id}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemId: ITEM_ID.toUpperCase(), quantity: 1, unitPrice: 1 }),
    })
    const res = await addPurchaseItem(req, { params: Promise.resolve({ id: p.id }) })
    expect(responseOf(res).status).toBe(200)
    const lines = await testDb.select().from(schema.purchaseItems)
    expect(lines.map((l) => l.itemName)).toEqual(['Washer'])
  })

  it('merging into an old line that stored the item id rewrites its name and adds the quantity', async () => {
    const p = await draft()
    await testDb.insert(schema.purchaseItems).values({
      tenantId: TENANT_ID, purchaseId: p.id, itemId: ITEM_ID, itemName: ITEM_ID,
      quantity: '2.000', unitPrice: '1.00', tax: '0', total: '2.00',
    })
    const res = await post(p.id, 'Washer')
    expect(responseOf(res).status).toBe(200)
    const lines = await testDb.select().from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.purchaseId, p.id))
    expect(lines.map((l) => [l.itemName, l.quantity])).toEqual([['Washer', '3.000']])
  })

  async function order(lines: Array<{ itemId: string | null; itemName: string }>) {
    await clearDocuments()
    const [o] = await testDb.insert(schema.purchaseOrders).values({
      tenantId: TENANT_ID, branchId: BRANCH_ID, orderNo: 'PO-0001',
      supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID,
      subtotal: '2', taxAmount: '0', total: '2', status: 'confirmed',
    }).returning()
    const rows = await testDb.insert(schema.purchaseOrderItems).values(lines.map((line) => ({
      tenantId: TENANT_ID, purchaseOrderId: o.id, itemId: line.itemId, itemName: line.itemName,
      quantity: '1.000', receivedQuantity: '0', unitPrice: '1.00', tax: '0', total: '1.00',
    }))).returning()
    return { o, rows }
  }

  function invoiceRequest(orderId: string, receivedQuantities: Record<string, string>) {
    return createInvoiceFromOrder(new NextRequest(`http://localhost/api/purchase-orders/${orderId}/create-invoice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ receivedQuantities }),
    }), { params: Promise.resolve({ id: orderId }) })
  }

  it('an invoice made from an order gives the linked line the catalogue name and keeps the free-text name', async () => {
    const { o, rows } = await order([
      { itemId: ITEM_ID, itemName: ITEM_ID },
      { itemId: null, itemName: 'Delivery' },
    ])
    const res = await invoiceRequest(o.id, Object.fromEntries(rows.map((r) => [r.id, '1'])))
    expect(responseOf(res).status).toBe(200)
    const lines = await testDb.select().from(schema.purchaseItems)
    expect(lines.map((l) => l.itemName).sort()).toEqual(['Delivery', 'Washer'])
  })

  it('an order line pointing at an item of another tenant is refused with no invoice written', async () => {
    const { o, rows } = await order([{ itemId: OTHER_ITEM_ID, itemName: 'Foreign' }])
    const res = await invoiceRequest(o.id, { [rows[0].id]: '1' })
    expect(responseOf(res).status).toBe(400)
    expect(await testDb.select().from(schema.purchases)).toHaveLength(0)
    expect(await testDb.select().from(schema.stockMovements)).toHaveLength(0)
  })

  it('a return of an old line that stored the item id carries the catalogue name', async () => {
    await clearDocuments()
    const [p] = await testDb.insert(schema.purchases).values({
      tenantId: TENANT_ID, branchId: BRANCH_ID, purchaseNo: 'PI-0002',
      supplierId: SUPPLIER_ID, warehouseId: WAREHOUSE_ID,
      subtotal: '1.00', taxAmount: '0.00', total: '1.00', status: 'paid', isReturn: false,
    }).returning()
    const [line] = await testDb.insert(schema.purchaseItems).values({
      tenantId: TENANT_ID, purchaseId: p.id, itemId: ITEM_ID, itemName: ITEM_ID,
      quantity: '1.000', unitPrice: '1.00', tax: '0.00', taxRate: '0', taxAmount: '0.00', total: '1.00',
    }).returning()
    const res = await returnPurchase(new NextRequest(`http://localhost/api/purchases/${p.id}/return`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ purchaseItemId: line.id, returnQuantity: 1 }] }),
    }), { params: Promise.resolve({ id: p.id }) })
    expect(responseOf(res).status).toBe(201)
    const returned = await testDb.select().from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.itemName, 'Washer'))
    expect(returned).toHaveLength(1)
  })

  it('an order line of another tenant that receives nothing does not block invoicing the rest', async () => {
    const { o, rows } = await order([
      { itemId: ITEM_ID, itemName: 'Washer' },
      { itemId: OTHER_ITEM_ID, itemName: 'Foreign' },
    ])
    const res = await invoiceRequest(o.id, { [rows[0].id]: '1', [rows[1].id]: '0' })
    expect(responseOf(res).status).toBe(200)
    const lines = await testDb.select().from(schema.purchaseItems)
    expect(lines.map((l) => l.itemName)).toEqual(['Washer'])
  })

  it.each([
    ['a name', { itemName: 'Washer' }, 200],
    ['no name', {}, 400],
  ])('adding a purchase order line with %s', async (_label, extra, status) => {
    const { o } = await order([{ itemId: null, itemName: 'Delivery' }])
    await testDb.update(schema.purchaseOrders).set({ status: 'draft' }).where(eq(schema.purchaseOrders.id, o.id))
    const res = await addOrderItem(new NextRequest(`http://localhost/api/purchase-orders/${o.id}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemId: ITEM_ID, quantity: 1, unitPrice: 1, ...extra }),
    }), { params: Promise.resolve({ id: o.id }) })
    expect(responseOf(res).status).toBe(status)
  })
})
