/** @jest-environment node */

/**
 * QA-021 (fix round 3): the supplier of an item has to be a supplier of the
 * company that writes the item.
 *
 * The picker of the item form used to be able to hand over the id of another
 * kind of record (a customer, a supplier of another company), and the routes
 * wrote it into items.supplierId, a column without a foreign key. Both the
 * creation and the update now check the row inside the transaction that writes
 * the item.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) {
    throw new Error('PGlite testPool is not initialized yet')
  }
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkPriceChangeAnomalies: jest.fn(),
}))

jest.mock('@/lib/files', () => ({
  deleteFromR2: jest.fn(async () => {}),
  keyFromUrl: jest.fn(() => null),
}))

jest.mock('@/lib/utils/file-cleanup', () => ({
  deleteFilesByDocument: jest.fn(async () => {}),
  releaseDocumentFiles: jest.fn(async () => []),
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createItem } from '@/app/api/items/route'
import { PUT as updateItem } from '@/app/api/items/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111113001'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111113002'
const USER_ID = '22222222-2222-4222-8222-222222223001'
const SUPPLIER_ID = '33333333-3333-4333-8333-333333333001'
const OTHER_SUPPLIER_ID = '33333333-3333-4333-8333-333333333002'
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444001'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@supplier-guard.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'supplier-guard',
      tenantName: 'Supplier Guard',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

describe('the supplier of an item belongs to the company (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
      ...basePool,
      async query(queryOrText, values) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values([
        {
          id: TENANT_ID,
          name: 'Supplier Guard',
          slug: 'supplier-guard',
          email: 'owner@supplier-guard.test',
          businessType: 'retail',
          currency: 'KWD',
          timezone: 'UTC',
          taxRate: '0',
          taxInclusive: false,
        },
        {
          id: OTHER_TENANT_ID,
          name: 'Other Company',
          slug: 'other-company',
          email: 'owner@other.test',
          businessType: 'retail',
          currency: 'KWD',
          timezone: 'UTC',
          taxRate: '0',
          taxInclusive: false,
        },
      ])

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'owner@supplier-guard.test',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Owner',
        role: 'owner',
        accessMode: 'company',
        isActive: true,
      })

      await tx.insert(schema.suppliers).values([
        { id: SUPPLIER_ID, tenantId: TENANT_ID, name: 'Acme Supplier' },
        { id: OTHER_SUPPLIER_ID, tenantId: OTHER_TENANT_ID, name: 'Other Supplier' },
      ])

      await tx.insert(schema.customers).values({
        id: CUSTOMER_ID,
        tenantId: TENANT_ID,
        name: 'Acme Customer',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
    __resetAppRoleCheckForTests()
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    await withoutTenant(async (tx) => {
      await tx.delete(schema.itemCostHistory)
      await tx.delete(schema.warehouseStock)
      await tx.delete(schema.items)
    })
  })

  it('POST refuses the id of a customer as the supplier of the item', async () => {
    const res = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Brake Pad',
        sellingPrice: 12,
        supplierId: CUSTOMER_ID,
      })
    )

    expect(res.status).toBe(400)

    const created = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.tenantId, TENANT_ID))
    )
    expect(created).toHaveLength(0)
  })

  it('POST refuses the id of a supplier of another company', async () => {
    const res = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Brake Disc',
        sellingPrice: 20,
        supplierId: OTHER_SUPPLIER_ID,
      })
    )

    expect(res.status).toBe(400)

    const created = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.tenantId, TENANT_ID))
    )
    expect(created).toHaveLength(0)
  })

  it('POST accepts a supplier of the company', async () => {
    const res = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Oil Filter',
        sellingPrice: 5,
        supplierId: SUPPLIER_ID,
      })
    )

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.supplierId).toBe(SUPPLIER_ID)
  })

  it('PUT refuses the id of a customer as the supplier of the item', async () => {
    const createRes = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Spark Plug',
        sellingPrice: 3,
        supplierId: SUPPLIER_ID,
      })
    )
    expect(createRes.status).toBe(200)
    const item = await createRes.json()

    const putRes = await updateItem(
      makeRequest(`http://localhost/api/items/${item.id}`, 'PUT', {
        name: 'Spark Plug',
        sellingPrice: 4,
        supplierId: CUSTOMER_ID,
      }),
      idParams(item.id)
    )

    expect(putRes.status).toBe(400)

    const [persisted] = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.id, item.id))
    )
    expect(persisted.supplierId).toBe(SUPPLIER_ID)
  })

  it('PUT accepts a supplier of the company', async () => {
    const createRes = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Air Filter',
        sellingPrice: 7,
      })
    )
    expect(createRes.status).toBe(200)
    const item = await createRes.json()

    const putRes = await updateItem(
      makeRequest(`http://localhost/api/items/${item.id}`, 'PUT', {
        name: 'Air Filter',
        sellingPrice: 8,
        supplierId: SUPPLIER_ID,
      }),
      idParams(item.id)
    )

    expect(putRes.status).toBe(200)
    const [persisted] = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.id, item.id))
    )
    expect(persisted.supplierId).toBe(SUPPLIER_ID)
  })
})
