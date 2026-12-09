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
const ITEM_ID = '55555555-5555-4555-8555-555555555555'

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
import { POST as createPurchaseReturn } from '@/app/api/purchases/[id]/return/route'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const mockAuthWithCompany = authWithCompany as jest.Mock

describe('POST /api/purchases/[id]/return per-line batch refunds (PGlite)', () => {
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
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue({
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
    })
    await testDb.delete(schema.supplierBalanceAudit)
    await testDb.delete(schema.stockMovements)
    await testDb.delete(schema.purchaseItems)
    await testDb.delete(schema.purchases)
  })

  it('refunds 1.00 (not 0.99) when returning SAR 0.33, 0.33, and 0.34 lines for the same SKU together', async () => {
    const [purchase] = await testDb
      .insert(schema.purchases)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        purchaseNo: 'PI-0001',
        supplierId: SUPPLIER_ID,
        warehouseId: WAREHOUSE_ID,
        subtotal: '1.00',
        taxAmount: '0.00',
        total: '1.00',
        status: 'paid',
        isReturn: false,
      })
      .returning()

    const insertedLines = await testDb
      .insert(schema.purchaseItems)
      .values([
        {
          tenantId: TENANT_ID,
          purchaseId: purchase.id,
          itemId: ITEM_ID,
          itemName: 'Washer',
          quantity: '1.000',
          unitPrice: '0.33',
          tax: '0.00',
          taxRate: '0',
          taxAmount: '0.00',
          total: '0.33',
        },
        {
          tenantId: TENANT_ID,
          purchaseId: purchase.id,
          itemId: ITEM_ID,
          itemName: 'Washer',
          quantity: '1.000',
          unitPrice: '0.33',
          tax: '0.00',
          taxRate: '0',
          taxAmount: '0.00',
          total: '0.33',
        },
        {
          tenantId: TENANT_ID,
          purchaseId: purchase.id,
          itemId: ITEM_ID,
          itemName: 'Washer',
          quantity: '1.000',
          unitPrice: '0.34',
          tax: '0.00',
          taxRate: '0',
          taxAmount: '0.00',
          total: '0.34',
        },
      ])
      .returning()

    const req = new NextRequest(`http://localhost/api/purchases/${purchase.id}/return`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: insertedLines.map((line) => ({
          purchaseItemId: line.id,
          returnQuantity: 1,
        })),
      }),
    })

    const res = await createPurchaseReturn(req, { params: Promise.resolve({ id: purchase.id }) })
    expect(res).toBeDefined()
    expect(res!.status).toBe(201)

    const body = (await res!.json()) as { id: string; total: string }
    expect(body.total).toBe('-1.000')

    const returnedLineRows = await testDb
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.purchaseId, body.id))
    expect(returnedLineRows.map((r) => r.total)).toEqual(['-0.330', '-0.330', '-0.340'])
  })
})
