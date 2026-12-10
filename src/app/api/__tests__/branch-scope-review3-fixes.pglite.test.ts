/** @jest-environment node */

/**
 * Station 1.9b, review round 3: the behaviour of the two route fixes of the
 * Carbon round 3 review (PGlite).
 *
 * - Finding 1: POST /api/items and PUT /api/items/[id] are company-only. The
 *   manifest classifies both as C and a scoped person is refused with 403
 *   COMPANY_SCOPE_REQUIRED before the body is read and before any query.
 * - Finding 2: POST /api/sales-orders/[id]/create-invoice checks the branch of
 *   the order before it locks the row, before its status or its lines reach an
 *   answer and before the INV counter is reserved.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { HANDLER_DISPOSITIONS } from '@/lib/branches/scope-coverage'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
  auth: jest.fn(),
}))

// The permission layer is not what these tests prove: without the mock a
// handler that checks the permission first would answer a different 403.
jest.mock('@/lib/auth/roles', () => {
  const actual = jest.requireActual('@/lib/auth/roles')
  return { ...actual, requirePermission: jest.fn(() => null), hasPermission: jest.fn(() => true) }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkPriceChangeAnomalies: jest.fn(),
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files')
  return {
    ...actual,
    storeFile: jest.fn(async () => ({ fileUrl: 'https://files.test/stored' })),
    deleteStoredFile: jest.fn(async () => {}),
  }
})

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createItem } from '@/app/api/items/route'
import { PUT as updateItem } from '@/app/api/items/[id]/route'
import { POST as createInvoice } from '@/app/api/sales-orders/[id]/create-invoice/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111a1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222a1'
const SCOPED_ID = '22222222-2222-4222-8222-2222222222a2'
const ACT_ID = '33333333-3333-4333-8333-3333333333a1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444a1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444a2'
const WH_A = '55555555-5555-4555-8555-5555555555a1'
const WH_B = '55555555-5555-4555-8555-5555555555a2'
const ITEM_ID = '66666666-6666-4666-8666-6666666666a1'
const SO_B = '77777777-7777-4777-8777-7777777777a2'

function actAs(userId: string, role: 'owner' | 'manager') {
  const session = {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@review3.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'review3-fixes',
      tenantName: 'Review 3 Fixes',
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
  mockAuthWithCompany.mockImplementation(async () => session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

function makeRequest(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Station 1.9b, review round 3: company-only item catalog and branch-first invoice (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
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
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'Review 3 Co',
        slug: 'review3-fixes',
        email: 'owner@review3.test',
        businessType: 'auto_service',
        currency: 'KWD',
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, name: 'Warehouse A', code: 'WH-A', branchId: BRANCH_A, isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, name: 'Warehouse B', code: 'WH-B', branchId: BRANCH_B, isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@review3.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_ID, tenantId: TENANT_ID, email: 'scoped@review3.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      await tx.insert(schema.items).values({
        id: ITEM_ID,
        tenantId: TENANT_ID,
        name: 'Brake Pad',
        sellingPrice: '10.000',
        costPrice: '5.000',
        isActive: true,
      })
      // A draft order of the OTHER branch: the old code locked it, answered
      // 400 with its status and reserved a number of the INV counter.
      await tx.insert(schema.salesOrders).values({
        id: SO_B,
        tenantId: TENANT_ID,
        orderNo: 'SO-B',
        warehouseId: WH_B,
        subtotal: '10.000',
        total: '10.000',
        status: 'draft',
      })
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
    actAs(SCOPED_ID, 'manager')
  })

  it('the manifest classifies the two item writes as C (finding 1)', () => {
    expect(HANDLER_DISPOSITIONS['src/app/api/items/route.ts#POST']?.d).toBe('C')
    expect(HANDLER_DISPOSITIONS['src/app/api/items/[id]/route.ts#PUT']?.d).toBe('C')
  })

  it('POST /api/items refuses a scoped person before the body is read (finding 1)', async () => {
    // The body is empty on purpose: a handler that read it first would answer
    // 400 instead of the refusal.
    const res = await createItem(makeRequest('http://localhost/api/items', 'POST', {}))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
  })

  it('PUT /api/items/[id] refuses a scoped person before the body is read (finding 1)', async () => {
    const res = await updateItem(
      makeRequest(`http://localhost/api/items/${ITEM_ID}`, 'PUT', {}),
      { params: Promise.resolve({ id: ITEM_ID }) }
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
  })

  it('POST /api/sales-orders/[id]/create-invoice refuses an order of another branch without leaking it and without reserving the INV counter (finding 2)', async () => {
    const res = await createInvoice(
      makeRequest(`http://localhost/api/sales-orders/${SO_B}/create-invoice`, 'POST', {}),
      { params: Promise.resolve({ id: SO_B }) }
    )

    if (!res) throw new Error('the handler answered nothing')
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body).toMatchObject({ reason: 'BRANCH_OUT_OF_SCOPE' })
    // The status of the order of the other branch never reaches the answer.
    expect(JSON.stringify(body)).not.toContain('Current status')
    expect(JSON.stringify(body)).not.toContain('draft')

    const [counters, sales] = await withoutTenant((tx) =>
      Promise.all([
        tx
          .select()
          .from(schema.documentCounters)
          .where(and(eq(schema.documentCounters.tenantId, TENANT_ID), eq(schema.documentCounters.series, 'INV'))),
        tx.select().from(schema.sales).where(eq(schema.sales.tenantId, TENANT_ID)),
      ])
    )
    expect(counters).toEqual([])
    expect(sales).toEqual([])
  })
})
