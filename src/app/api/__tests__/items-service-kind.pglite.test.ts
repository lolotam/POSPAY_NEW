/** @jest-environment node */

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
}))

import { authWithCompany } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createItem } from '@/app/api/items/route'
import { PUT as updateItem } from '@/app/api/items/[id]/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111112001'
const USER_ID = '22222222-2222-4222-8222-222222222001'
const ACT_ID = 'aaaa1111-1111-4111-8111-111111112001'
const BRANCH_ID = 'bbbb1111-1111-4111-8111-111111112001'
const WAREHOUSE_ID = 'cccc1111-1111-4111-8111-111111112001'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'salon@example.com',
      name: 'Salon Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-items-test',
      tenantName: 'Salon Items Test',
      businessType: 'salon',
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

describe('items route service catalog rules (PGlite)', () => {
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
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Salon Items Test',
        slug: 'salon-items-test',
        email: 'salon@example.com',
        businessType: 'salon',
        currency: 'KWD',
        timezone: 'UTC',
        taxRate: '0',
        taxInclusive: false,
      })

      await tx.insert(schema.users).values({
        id: USER_ID,
        tenantId: TENANT_ID,
        email: 'salon@example.com',
        passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
        fullName: 'Salon Owner',
        role: 'owner',
      })

      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Salon Main',
        businessType: 'salon',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.branches).values({
        id: BRANCH_ID,
        tenantId: TENANT_ID,
        activityId: ACT_ID,
        name: 'Main Branch',
        code: 'MAIN',
        isDefault: true,
        isActive: true,
      })

      await tx.insert(schema.warehouses).values({
        id: WAREHOUSE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        name: 'Main Store',
        code: 'MAIN-WH',
        isDefault: true,
        isActive: true,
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

  it('POST creates a service and forces trackStock, trackBatches, and trackSerialNumbers to false', async () => {
    const res = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Haircut',
        sellingPrice: 15,
        kind: 'service',
        durationMinutes: 30,
      })
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.kind).toBe('service')
    expect(body.durationMinutes).toBe(30)
    expect(body.trackStock).toBe(false)
    expect(body.trackBatches).toBe(false)
    expect(body.trackSerialNumbers).toBe(false)

    const stockRows = await withoutTenant((tx) =>
      tx.select().from(schema.warehouseStock).where(eq(schema.warehouseStock.itemId, body.id))
    )
    expect(stockRows).toHaveLength(0)
  })

  it.each([
    { label: 'missing duration', payload: { name: 'Missing Dur', sellingPrice: 10, kind: 'service' } },
    { label: 'zero duration', payload: { name: 'Zero Dur', sellingPrice: 10, kind: 'service', durationMinutes: 0 } },
    { label: '1441 duration', payload: { name: 'Too Long', sellingPrice: 10, kind: 'service', durationMinutes: 1441 } },
  ])('POST rejects service with $label', async ({ payload }) => {
    const res = await createItem(makeRequest('http://localhost/api/items', 'POST', payload))
    expect(res.status).toBe(400)

    const created = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.tenantId, TENANT_ID))
    )
    expect(created).toHaveLength(0)
  })

  it.each([
    { label: 'trackStock=true', extra: { trackStock: true } },
    { label: 'currentStock', extra: { currentStock: 5 } },
    { label: 'minStock', extra: { minStock: 2 } },
    { label: 'reorderQty', extra: { reorderQty: 4 } },
    { label: 'binLocation', extra: { binLocation: 'A-01' } },
  ])('POST rejects service with $label', async ({ extra }) => {
    const res = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Invalid Service',
        sellingPrice: 10,
        kind: 'service',
        durationMinutes: 30,
        ...extra,
      })
    )
    expect(res.status).toBe(400)

    const created = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.tenantId, TENANT_ID))
    )
    expect(created).toHaveLength(0)
  })

  it('PUT rejects converting a product to service when the item still has stock', async () => {
    const createRes = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Shampoo',
        sellingPrice: 12,
        currentStock: 5,
      })
    )
    expect(createRes.status).toBe(200)
    const product = await createRes.json()

    const putRes = await updateItem(
      makeRequest(`http://localhost/api/items/${product.id}`, 'PUT', {
        name: 'Shampoo',
        sellingPrice: 12,
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
      }),
      idParams(product.id)
    )
    expect(putRes.status).toBe(400)

    const [persisted] = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.id, product.id))
    )
    expect(persisted.kind).toBe('product')
    expect(persisted.durationMinutes).toBeNull()
  })

  it('PUT service -> product clears durationMinutes', async () => {
    const createRes = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Facial Treatment',
        sellingPrice: 30,
        kind: 'service',
        durationMinutes: 45,
      })
    )
    expect(createRes.status).toBe(200)
    const service = await createRes.json()

    const putRes = await updateItem(
      makeRequest(`http://localhost/api/items/${service.id}`, 'PUT', {
        name: 'Facial Kit',
        sellingPrice: 30,
        kind: 'product',
      }),
      idParams(service.id)
    )
    expect(putRes.status).toBe(200)
    const updated = await putRes.json()
    expect(updated.kind).toBe('product')
    expect(updated.durationMinutes).toBeNull()

    const [persisted] = await withoutTenant((tx) =>
      tx.select().from(schema.items).where(eq(schema.items.id, service.id))
    )
    expect(persisted.kind).toBe('product')
    expect(persisted.durationMinutes).toBeNull()
  })

  it('PUT on a service without trackStock keeps trackStock false', async () => {
    const createRes = await createItem(
      makeRequest('http://localhost/api/items', 'POST', {
        name: 'Manicure',
        sellingPrice: 15,
        kind: 'service',
        durationMinutes: 30,
      })
    )
    expect(createRes.status).toBe(200)
    const service = await createRes.json()

    const putRes = await updateItem(
      makeRequest(`http://localhost/api/items/${service.id}`, 'PUT', {
        name: 'Manicure Deluxe',
        sellingPrice: 20,
        durationMinutes: 40,
      }),
      idParams(service.id)
    )
    expect(putRes.status).toBe(200)
    const updated = await putRes.json()
    expect(updated.kind).toBe('service')
    expect(updated.durationMinutes).toBe(40)
    expect(updated.trackStock).toBe(false)
    expect(updated.trackBatches).toBe(false)
    expect(updated.trackSerialNumbers).toBe(false)
  })
})
